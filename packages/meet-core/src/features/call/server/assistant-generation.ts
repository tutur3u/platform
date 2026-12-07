import {
  meetAiModelCandidates,
  readMeetAiPlanModels,
} from '../../live-assistant/server/meet-ai-model-choice';
import { meetProviderFailure } from '../../live-assistant/server/meet-ai-provider-failure';
import { executeMeetAiCandidates } from '../../live-assistant/server/meet-ai-routing';
import {
  readRoomAiSettings,
  resolveRoomAiPayer,
} from '../../live-assistant/server/meet-ai-settings';
import { admitMeetChatCredits, runMeetChatAttempt } from './meet-chat-attempt';
import { roomSearchCreditStep } from '../../live-assistant/server/refusals';
import { MEETING_APP } from '@tuturuuu/meet-core/runtime';
import {
  isScenarioAssistantAccess,
  MIRA_ATTENDEE_POLL_GUARDRAIL,
  resolveRoomScenarioPrompt,
} from './scenario-assistant';
import {
  requireMiraAttendeeAuthority,
  requireRoomMiraAuthority,
  requireRoomMiraFence,
} from '../../live-assistant/server/room-mira-authority';
import { roomMiraProviderFetch } from '../../live-assistant/server/room-mira-provider-fetch';
import 'server-only';
import { meetAiBillingWorkspaceId } from '../../live-assistant/server/mira-billing';
import type { AssistantStream } from './assistant-stream';
import type { AssistantTiming } from './assistant-timing';
import {
  answerMeetChat,
  type MeetAssistantMessage,
} from '@tuturuuu/ai/meetings/chat';
import { roomReplyLanguage } from './room-reply-language';
import type { MeetSearchIssue } from '@tuturuuu/ai/meetings/public-chat-search';
import { createMeetWorkspaceTools } from '@tuturuuu/ai/meetings/workspace-tools';
import { workspaceAllowsGoogleSearch } from '@tuturuuu/ai/tools/workspace-search-policy';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import {
  getPermissions,
  verifyWorkspaceMembershipType,
} from '@tuturuuu/utils/workspace-helper';
import { meetProactiveAnswerOptionsSchema } from '@tuturuuu/realtime/meet';
import { z } from 'zod';
import { MeetCallAccessError } from '../lib/call-access';
import {
  gateProactiveAnswer,
  proactiveMiraInstructions,
} from './proactive-instructions';
import { withObservedUsage } from './chat-billing';
import { getMeetChatModel } from './chat-model';
import { isMeetMiraSearchEnabled } from './mira-search-flag';
import { roomSearchPrivacy } from './room-search-privacy';
import {
  readMeetingSearchProjects,
  readSearchWorkspaceNames,
} from './room-search-projects';
import {
  callRoomService,
  personalWorkspace,
  type MeetCallRouteAccess,
} from './room-service';

import {
  readRoomChatBilling,
  reconcileRoomChatBilling,
  roomBillingRequestId,
  roomChatRecoveryAvailable,
  finalizeRoomChatBilling,
} from './room-chat-billing-receipt';

type Access = MeetCallRouteAccess;
export type PrivateAssistantReview = {
  text: string;
  continuation: string;
  approvals: Array<{ id: string; toolName: string; input: unknown }>;
  workspaceId: string;
  workspaceName: string;
  timezone: string;
  status: 'ready' | 'executing' | 'interrupted' | 'shared' | 'discarded';
  revision: number;
};
const roomContextSchema = z.object({
  chat: z.array(
    z.object({
      body: z.string(),
      displayName: z.string(),
      assistant: z.boolean().optional(),
    })
  ),
  prompt: z.string(),
  meetingContext: z.object({
    observedAt: z.string(),
    participantCount: z.number().int().nonnegative(),
    deviceCount: z.number().int().nonnegative(),
    participants: z.array(
      z.object({ displayName: z.string(), role: z.string() })
    ),
  }),
  searchNames: z.array(z.string()).optional(),
  searchChat: z.array(z.string()).optional(),
  /** The room admitted the requester's search, or its search budget is spent. */
  search: z.union([z.literal(true), z.literal('rate_limited')]).optional(),
  /** The room's proactive answer settings; absent on rooms that predate them. */
  proactive: meetProactiveAnswerOptionsSchema.optional(),
  /** The room language the host set; absent on rooms that predate it. */
  roomLanguage: z.string().optional(),
});

/**
 * Runs independent read-only checks together and reports the first failure
 * in the listed order, so a refusal reads the same as when they run in turn.
 */
async function inOrder<T extends readonly unknown[]>(work: {
  [K in keyof T]: Promise<T[K]>;
}): Promise<T> {
  const settled = await Promise.allSettled(work);
  for (const result of settled)
    if (result.status === 'rejected') throw result.reason;
  return settled.map(
    (result) => (result as PromiseFulfilledResult<unknown>).value
  ) as unknown as T;
}
type RoomContext = z.infer<typeof roomContextSchema>;

export async function generateMeetAssistant(
  access: Access,
  input: {
    messageId: string;
    timezone: string;
    locale?: string;
    timing?: AssistantTiming;
    stream?: AssistantStream;
    signal?: AbortSignal;
    workspaceId?: string;
    attendee?: true;
    proactive?: true;
    resume?: { revision: number; approved: boolean };
    /** The requester chose "Search the web" for this question; off when the deployment disables it. */
    search?: 'requested' | 'off';
  }
) {
  const scenario = isScenarioAssistantAccess(access);
  if (scenario && input.proactive)
    throw new MeetCallAccessError(
      403,
      'Proactive Mira is unavailable in scenario sessions',
      'MIRA_PROACTIVE_DISABLED'
    );
  // Attendee and proactive turns never open a requester's workspace or tools.
  const roomOnly = !!(input.attendee || input.proactive);
  const explicitSearch = !scenario && input.search === 'requested' && !roomOnly;
  const automaticSearch =
    !scenario &&
    !roomOnly &&
    !input.resume &&
    input.search !== 'off' &&
    !explicitSearch &&
    isMeetMiraSearchEnabled();
  const roomStarted = performance.now();
  const billingActorId = access.guest
    ? access.meeting.creator_id
    : access.user.id;
  const roomBilling = input.attendee
    ? {
        meetingId: access.meeting.id,
        messageId: input.messageId,
        requesterId: access.user.id,
        actorId: billingActorId,
        workspaceId: meetAiBillingWorkspaceId(access.meeting),
      }
    : undefined;
  if (roomBilling) {
    const receipt = await readRoomChatBilling(roomBilling);
    if (receipt) {
      const reconciled = await reconcileRoomChatBilling(roomBilling, receipt);
      if (reconciled === 'pending')
        throw new MeetCallAccessError(
          503,
          'Room Mira usage settlement is still pending',
          'MIRA_ATTENDEE_SETTLEMENT_PENDING'
        );
      await callRoomService(access, {
        action: 'ai.finish',
        messageId: input.messageId,
        costUsd: receipt.providerCostUsd ?? null,
      }).catch(() => undefined);
      throw new MeetCallAccessError(
        409,
        'Mira stopped this answer',
        'MIRA_ATTENDEE_STOPPED'
      );
    }
  }
  let room: { apiKey?: string; billingWorkspaceId: string };
  let payer:
    | Awaited<ReturnType<typeof resolveRoomAiPayer>>
    | {
        workspaceId: string;
        models: Record<string, never>;
        revalidate: undefined;
        sourceKind: undefined;
      };
  if (roomBilling) {
    room = {
      apiKey: await requireMiraAttendeeAuthority(access),
      billingWorkspaceId: roomBilling.workspaceId,
    };
    if (!(await roomChatRecoveryAvailable()))
      throw new MeetCallAccessError(
        503,
        'Mira attendee answers are temporarily unavailable',
        'MIRA_ATTENDEE_RECOVERY_UNAVAILABLE'
      );
    await requireRoomMiraFence(access);
    const selectedSettings = await readRoomAiSettings(access.meeting.id);
    payer =
      selectedSettings?.settings.creditSource.kind !== 'workspace_key'
        ? {
            workspaceId: roomBilling.workspaceId,
            models: {},
            revalidate: undefined,
            sourceKind: undefined,
          }
        : await resolveRoomAiPayer(access.meeting, selectedSettings);
  } else {
    // The workspace setting and AI acceptance clear before the room is
    // contacted; the room's consent fence and the payer read then overlap.
    room = await requireRoomMiraAuthority(access);
    [, payer] = await inOrder<
      [void, Awaited<ReturnType<typeof resolveRoomAiPayer>>]
    >([requireRoomMiraFence(access), resolveRoomAiPayer(access.meeting)]);
  }
  const wsId = payer.workspaceId;
  input.timing?.record(
    'room_authority_and_consent',
    performance.now() - roomStarted
  );
  const existing = input.resume
    ? await callRoomService<PrivateAssistantReview>(access, {
        action: 'ai.review.get',
        messageId: input.messageId,
      })
    : undefined;
  const attendeeModel = roomBilling ? await getMeetChatModel(wsId) : undefined;
  const attendeeAdmission = attendeeModel
    ? await admitMeetChatCredits(
        {
          userId: billingActorId,
          workspaceId: wsId,
          model: attendeeModel,
          inputBudget: 36000,
        },
        403
      )
    : undefined;
  const db = await createAdminClient({ noCookie: true });
  const workspaceId = roomOnly
    ? wsId
    : (existing?.workspaceId ??
      input.workspaceId ??
      (await personalWorkspace(access.user.id)));
  let workspaceName = 'Workspace';
  let permissions: Awaited<ReturnType<typeof getPermissions>> | undefined;
  if (!roomOnly && !access.guest) {
    const membership = await verifyWorkspaceMembershipType({
      supabase: db,
      userId: access.user.id,
      wsId: workspaceId,
      requiredType: 'MEMBER',
    });
    if (!membership.ok)
      throw new MeetCallAccessError(403, 'Workspace access denied');
    const { data: workspace } = await db
      .from('workspaces')
      .select('name')
      .eq('id', workspaceId)
      .single();
    workspaceName = workspace?.name ?? workspaceName;
    permissions = await getPermissions({
      wsId: workspaceId,
      user: access.user,
    });
  }
  // The paying workspace's plan models load while the room reserves the turn.
  const planModels =
    !roomBilling && !input.resume && MEETING_APP === 'meet'
      ? readMeetAiPlanModels(payer.workspaceId)
      : undefined;
  planModels?.catch(() => undefined);
  const contextStarted = performance.now();
  let context: RoomContext;
  let searchPolicyDenied = false;
  let messages: MeetAssistantMessage[] | undefined;
  if (input.resume) {
    const review = await callRoomService<PrivateAssistantReview>(access, {
      action: 'ai.review.claim',
      messageId: input.messageId,
      revision: input.resume.revision,
    });
    let saved: { messages: MeetAssistantMessage[]; context: RoomContext };
    try {
      const raw = JSON.parse(review.continuation);
      if (!raw || !Array.isArray(raw.messages))
        throw new Error('Invalid review continuation');
      saved = {
        messages: raw.messages,
        context: roomContextSchema.parse(raw.context),
      };
    } catch {
      await callRoomService(access, {
        action: 'ai.finish',
        messageId: input.messageId,
        costUsd: 0,
      }).catch(() => undefined);
      throw new MeetCallAccessError(409, 'Review data is unavailable');
    }
    context = saved.context;
    messages = [
      ...saved.messages,
      {
        role: 'tool',
        content: review.approvals.map((approval) => ({
          type: 'tool-approval-response' as const,
          approvalId: approval.id,
          approved: input.resume!.approved,
        })),
      },
    ];
  } else {
    // Room chat Mira may ground on Google Search for every question; the
    // model calls it only for current public facts. The explicit "Search the
    // web" choice still forces a search before the answer. Both the meeting
    // and paying workspaces must allow Search, and a workspace-key payer
    // never searches, as in private Mira.
    const searchAllowed =
      !scenario &&
      (explicitSearch || automaticSearch) &&
      payer.sourceKind !== 'workspace_key' &&
      (
        await Promise.all(
          [...new Set([access.meeting.ws_id, wsId])].map((id) =>
            workspaceAllowsGoogleSearch(db, id)
          )
        )
      ).every(Boolean);
    searchPolicyDenied = input.search === 'requested' && !searchAllowed;
    context = await callRoomService<RoomContext>(access, {
      action: 'ai.reserve',
      messageId: input.messageId,
      ...(input.attendee ? { attendee: true } : {}),
      ...(input.proactive ? { proactive: true } : {}),
      ...(searchAllowed ? { search: true } : {}),
    });
  }
  input.timing?.record(
    'room_context_and_request_reservation',
    performance.now() - contextStarted
  );
  // Search runs only after the room matched the question to its author and
  // admitted it within its search budget.
  const searchPrivacy =
    !roomOnly && !messages && !scenario && context.search === true
      ? roomSearchPrivacy(access.meeting.id, {
          searchNames: context.searchNames,
          searchChat: context.searchChat,
          projects: await readMeetingSearchProjects(db, access.meeting).catch(
            () => undefined
          ),
          workspaceNames: await readSearchWorkspaceNames(db, [
            access.meeting.ws_id,
            workspaceId,
          ]).catch(() => undefined),
        })
      : undefined;
  // Automatic search falls back to an ungrounded answer without a notice.
  let searchIssue: MeetSearchIssue | undefined =
    input.search === 'off' ||
    searchPolicyDenied ||
    (explicitSearch && context.search === true && !searchPrivacy)
      ? 'search_unavailable'
      : explicitSearch && context.search === 'rate_limited'
        ? 'search_rate_limited'
        : undefined;
  const searchNotice = (feedback: typeof deliveryNotice) => ({
    ...feedback,
    ...(searchIssue
      ? { notices: [...(feedback?.notices ?? []), searchIssue] }
      : {}),
  });
  let costUsd: number | null = 0;
  let settlement: Record<string, unknown> | undefined;
  let deliveryNotice:
    | Pick<
        Awaited<ReturnType<typeof executeMeetAiCandidates>>,
        'notices' | 'providerWarning'
      >
    | undefined;
  try {
    const scenarioInstructions = scenario
      ? await resolveRoomScenarioPrompt(access.meeting.id, input.attendee)
      : input.proactive
        ? proactiveMiraInstructions(context.proactive)
        : input.attendee
          ? MIRA_ATTENDEE_POLL_GUARDRAIL
          : undefined;
    const inputBudget =
      3 *
        (JSON.stringify(messages ?? context).length +
          (scenarioInstructions?.length ?? 0) +
          6000) +
      8192;
    let searchCreditStep: Promise<void> | undefined;
    let outputStarted = false;
    const candidates = attendeeModel
      ? [attendeeModel]
      : MEETING_APP === 'meet'
        ? await meetAiModelCandidates(payer, 'chat', inputBudget, planModels)
        : [await getMeetChatModel(wsId)];
    const { result: answer, ...routingNotice } = await executeMeetAiCandidates(
      candidates,
      {
        feature: 'meet_room_chat',
        workspaceId: wsId,
        userId: billingActorId,
        meetingId: access.meeting.id,
        requestId: `${access.meeting.id}:${input.messageId}:${input.resume?.revision ?? 'initial'}`,
        environmentKey: room.apiKey,
        revalidatePayer: payer.revalidate,
        workspaceKey: payer.sourceKind === 'workspace_key',
        // A review can have applied a tool action. An attendee turn has one durable billing run.
        maxCandidates: input.resume || roomBilling ? 1 : 2,
        outputStarted: () => outputStarted,
      },
      ({ model, credential, requestId }) =>
        runMeetChatAttempt(
          {
            userId: billingActorId,
            workspaceId: wsId,
            model,
            credential,
            inputBudget,
            requestId: roomBilling
              ? roomBillingRequestId(roomBilling)
              : requestId,
            ...(roomBilling
              ? {
                  roomBilling,
                  admission: attendeeAdmission,
                  finalizeChat: (charge) =>
                    finalizeRoomChatBilling(roomBilling, charge),
                }
              : {}),
            meetingId: access.meeting.id,
            allowSearch:
              !scenario && !!searchPrivacy && credential.billing === 'credits',
            ...(scenario && MEETING_APP === 'meet'
              ? { activity: 'scenario' as const }
              : {}),
            onReserved: input.stream?.open,
            timing: input.timing,
            onSearchCreditsUnavailable: () => {
              if (!explicitSearch) return;
              searchIssue = 'search_credits_unavailable';
              if (input.stream && !access.guest)
                searchCreditStep = roomSearchCreditStep({
                  userId: access.user.id,
                  workspaceId: wsId,
                  meetingId: access.meeting.id,
                  isHost: access.isHost,
                })
                  .then((step) => {
                    outputStarted = true;
                    input.stream?.emit(step);
                  })
                  .catch(() => {
                    console.warn('Room Mira Search credit notice unavailable');
                  });
            },
          },
          async (cap, allowSearch, providerBilling) => {
            const provider = roomMiraProviderFetch(
              access,
              input.messageId,
              model,
              credential.providerOptions.fetch,
              providerBilling
            );
            costUsd = null;
            const generated = await answerMeetChat(
              context.chat,
              cap,
              context.prompt,
              model,
              {
                ...context.meetingContext,
                title: access.meeting.name ?? 'Untitled meeting',
                timezone: existing?.timezone ?? input.timezone,
              },
              {
                messages,
                inputTokenBudget: inputBudget,
                recordTiming: input.timing?.record,
                onProgress: input.stream
                  ? (event) => {
                      if (event.type !== 'tool_step') return;
                      outputStarted = true;
                      input.stream?.emit(event);
                    }
                  : undefined,
                signal: input.stream?.signal ?? input.signal,
                replyLanguage: roomReplyLanguage(context, input.locale),
                ...(input.proactive ? { singlePass: true } : {}),
                allowSearch: !scenario && allowSearch,
                search: !scenario && explicitSearch && !!searchPrivacy,
                automaticSearch:
                  !scenario && !explicitSearch && !!searchPrivacy,
                searchPrivacy: scenario ? undefined : searchPrivacy,
                ...(input.attendee ? { audience: 'attendee' as const } : {}),
                provider: {
                  ...credential.providerOptions,
                  fetch: provider.fetch,
                  signal: provider.signal,
                },
                scenarioInstructions,
                workspaceTools:
                  roomOnly || scenario
                    ? undefined
                    : createMeetWorkspaceTools(
                        {
                          userId: access.user.id,
                          wsId: workspaceId,
                          creditWsId: wsId,
                          supabase: db,
                          timezone: existing?.timezone ?? input.timezone,
                        },
                        permissions?.withoutPermission ?? (() => true)
                      ),
              }
            ).catch((error: unknown) => {
              const observed = provider.observed();
              costUsd = observed ? observed.costUsd : 0;
              throw withObservedUsage(
                provider.withdrawn() ??
                  meetProviderFailure(
                    error,
                    !observed,
                    provider.dispatchUncertain()
                  ),
                observed
              );
            });
            costUsd = generated.costUsd;
            if (generated.finishReason === 'content-filter')
              throw withObservedUsage(
                new MeetCallAccessError(
                  422,
                  'Mira reply was filtered',
                  'content_filtered'
                ),
                generated
              );
            return generated;
          }
        )
    ).finally(() => searchCreditStep);
    deliveryNotice = routingNotice;
    costUsd = answer.costUsd;
    const gated = input.proactive
      ? gateProactiveAnswer(
          answer.text,
          context.proactive?.confidence ?? 'balanced'
        )
      : undefined;
    const answerText = gated && 'answer' in gated ? gated.answer : answer.text;
    if (gated && 'skip' in gated) {
      await callRoomService(access, {
        action: 'ai.finish',
        messageId: input.messageId,
        costUsd,
      }).catch(() => undefined);
      return { ok: true, skipped: true, ...deliveryNotice };
    }
    searchIssue ??= answer.searchIssue;
    if (!answerText.trim() && !answer.approvals?.length)
      throw new MeetCallAccessError(
        503,
        'AI returned no answer. Please try again.'
      );
    settlement = answer.privateResult
      ? {
          action: 'ai.review.save',
          messageId: input.messageId,
          costUsd,
          review: {
            text: answerText.slice(0, 16000),
            continuation: JSON.stringify({
              messages: answer.messages,
              context,
            }),
            approvals: answer.approvals,
            workspaceId,
            workspaceName,
            timezone: existing?.timezone ?? input.timezone,
          },
        }
      : {
          action: 'ai.finish',
          messageId: input.messageId,
          body: answerText.slice(0, 16000),
          costUsd,
        };
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const deliveryStarted = performance.now();
        await callRoomService(access, settlement).finally(() => {
          input.timing?.record(
            'room_delivery',
            performance.now() - deliveryStarted
          );
        });
        return {
          ok: true,
          ...searchNotice(deliveryNotice),
          ...(answer.privateResult ? { reviewId: input.messageId } : {}),
        };
      } catch (error) {
        if (attempt === 2) throw error;
        await new Promise((resolve) =>
          setTimeout(resolve, 250 * (attempt + 1))
        );
      }
    }
  } catch (error) {
    if (
      error instanceof MeetCallAccessError &&
      error.code === 'MIRA_ATTENDEE_SETTLEMENT_PENDING'
    )
      throw error;
    if (settlement) {
      try {
        const deliveryStarted = performance.now();
        await callRoomService(access, settlement).finally(() => {
          input.timing?.record(
            'room_delivery',
            performance.now() - deliveryStarted
          );
        });
        return {
          ok: true,
          ...searchNotice(deliveryNotice),
          ...(settlement.action === 'ai.review.save'
            ? { reviewId: input.messageId }
            : {}),
        };
      } catch {
        // Retain any saved review and record incurred usage when delivery stays unavailable.
      }
    }
    await callRoomService(access, {
      action: 'ai.finish',
      messageId: input.messageId,
      costUsd,
    }).catch(() => undefined);
    throw error;
  }
  throw new MeetCallAccessError(503, 'Assistant response unavailable');
}
