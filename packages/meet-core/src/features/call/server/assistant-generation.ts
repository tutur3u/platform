import { getScenarioPrompt } from '@tuturuuu/meet-core/parley/repository';
import { MEETING_APP } from '@tuturuuu/meet-core/runtime';
import {
  requireMiraAttendeeAuthority,
  requireRoomMiraAuthority,
  requireRoomMiraFence,
} from '../../live-assistant/server/room-mira-authority';
import { roomMiraProviderFetch } from '../../live-assistant/server/room-mira-provider-fetch';
import 'server-only';
import { meetAiBillingWorkspaceId } from '../../live-assistant/server/mira-billing';
import { capMaxOutputTokensByCredits } from '@tuturuuu/ai/credits/cap-output-tokens';
import { checkAiCredits } from '@tuturuuu/ai/credits/check-credits';
import {
  answerMeetChat,
  type MeetAssistantMessage,
} from '@tuturuuu/ai/meetings/chat';
import { meetReplyLanguage } from '@tuturuuu/ai/meetings/chat-language';
import { createMeetWorkspaceTools } from '@tuturuuu/ai/meetings/workspace-tools';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import {
  getPermissions,
  verifyWorkspaceMembershipType,
} from '@tuturuuu/utils/workspace-helper';
import { z } from 'zod';
import { MeetCallAccessError } from '../lib/call-access';
import { billMeetChat, withObservedUsage } from './chat-billing';
import { getMeetChatModel } from './chat-model';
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
});
type RoomContext = z.infer<typeof roomContextSchema>;

export async function generateMeetAssistant(
  access: Access,
  input: {
    messageId: string;
    timezone: string;
    locale?: string;
    workspaceId?: string;
    attendee?: true;
    resume?: { revision: number; approved: boolean };
  }
) {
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
  const room = roomBilling
    ? {
        apiKey: await requireMiraAttendeeAuthority(access),
        billingWorkspaceId: roomBilling.workspaceId,
      }
    : await requireRoomMiraAuthority(access);
  if (roomBilling && !(await roomChatRecoveryAvailable()))
    throw new MeetCallAccessError(
      503,
      'Mira attendee answers are temporarily unavailable',
      'MIRA_ATTENDEE_RECOVERY_UNAVAILABLE'
    );
  await requireRoomMiraFence(access);
  const wsId = room.billingWorkspaceId;
  const existing = input.resume
    ? await callRoomService<PrivateAssistantReview>(access, {
        action: 'ai.review.get',
        messageId: input.messageId,
      })
    : undefined;
  const db = await createAdminClient({ noCookie: true });
  // Only the interactive assistant can access a requester-selected workspace.
  const workspaceId = input.attendee
    ? wsId
    : (existing?.workspaceId ??
      input.workspaceId ??
      (await personalWorkspace(access.user.id)));
  let workspaceName = 'Workspace';
  let permissions: Awaited<ReturnType<typeof getPermissions>> | undefined;
  if (!input.attendee && !access.guest) {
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
  const model = await getMeetChatModel(wsId);
  const allowance = await checkAiCredits(wsId, model.id, 'chat', {
    userId: billingActorId,
    estimatedInputTokens: existing
      ? Math.ceil(existing.continuation.length / 2) + 24000
      : 36000,
  });
  if (!allowance.allowed)
    throw new MeetCallAccessError(
      403,
      'AI credits unavailable for the hosting workspace',
      'MIRA_CREDITS_UNAVAILABLE'
    );
  const cap = await capMaxOutputTokensByCredits(
    db,
    model.id,
    Math.min(allowance.maxOutputTokens ?? 2048, 2048),
    allowance.remainingCredits
  );
  if (!cap)
    throw new MeetCallAccessError(
      402,
      'AI credits exhausted',
      'MIRA_CREDITS_UNAVAILABLE'
    );
  let context: RoomContext;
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
  } else
    context = await callRoomService<RoomContext>(access, {
      action: 'ai.reserve',
      messageId: input.messageId,
      ...(input.attendee ? { attendee: true } : {}),
    });
  let costUsd: number | null = 0;
  let settlement: Record<string, unknown> | undefined;
  try {
    const scenarioInstructions = input.attendee
      ? 'When asked about a poll or quiz described in consented room chat, respond in room chat. Never claim to vote, submit an answer, or change results.'
      : MEETING_APP === 'parley'
        ? await getScenarioPrompt(access.meeting.id)
        : undefined;
    const inputBudget =
      3 *
        (JSON.stringify(messages ?? context).length +
          (scenarioInstructions?.length ?? 0) +
          6000) +
      8192;
    const answer = await billMeetChat(
      {
        userId: billingActorId,
        workspaceId: wsId,
        model,
        maxOutputTokens: cap,
        inputBudget,
        remainingCredits: allowance.remainingCredits,
        requestId: roomBilling
          ? roomBillingRequestId(roomBilling)
          : `${access.meeting.id}:${input.messageId}:${input.resume?.revision ?? 'initial'}`,
        ...(roomBilling
          ? {
              roomBilling,
              finalizeChat: (charge) =>
                finalizeRoomChatBilling(roomBilling, charge),
            }
          : {}),
        meetingId: access.meeting.id,
        allowSearch: !input.attendee && !messages && MEETING_APP !== 'parley',
      },
      async (allowSearch, providerBilling) => {
        // Every provider request, including later steps and web search,
        // re-verifies the fence and this request's source consent first.
        const provider = roomMiraProviderFetch(
          access,
          input.messageId,
          model,
          undefined,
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
            // A resumed review keeps its saved chat and question, so the
            // rule matches the replyLanguage already in its saved messages.
            replyLanguage: meetReplyLanguage(
              context.chat,
              context.prompt,
              input.locale
            ),
            allowSearch,
            ...(input.attendee ? { audience: 'attendee' as const } : {}),
            provider: { apiKey: room.apiKey, fetch: provider.fetch },
            scenarioInstructions,
            workspaceTools: input.attendee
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
          // Both settlements carry the usage of answers already received:
          // the room cost (null when unpriced) and AI Studio credits.
          const observed = provider.observed();
          costUsd = observed ? observed.costUsd : 0;
          throw withObservedUsage(provider.withdrawn() ?? error, observed);
        });
        costUsd = generated.costUsd;
        return generated;
      }
    );
    costUsd = answer.costUsd;
    if (!answer.text.trim() && !answer.approvals?.length)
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
            text: answer.text.slice(0, 16000),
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
          body: answer.text.slice(0, 16000),
          costUsd,
        };
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await callRoomService(access, settlement);
        return {
          ok: true,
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
        await callRoomService(access, settlement);
        return {
          ok: true,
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
