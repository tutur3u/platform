import 'server-only';
import type { AssistantStream } from './assistant-stream';
import type { AssistantTiming } from './assistant-timing';
import { watchPrivateAssistantLifecycle } from './private-assistant-lifecycle';
import { answerMeetChat } from '@tuturuuu/ai/meetings/chat';
import { workspaceAllowsGoogleSearch } from '@tuturuuu/ai/tools/workspace-search-policy';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { MEETING_APP } from '../../../runtime';
import { meetAiModelCandidates } from '../../live-assistant/server/meet-ai-model-choice';
import { meetProviderFailure } from '../../live-assistant/server/meet-ai-provider-failure';
import {
  executeMeetAiCandidates,
  trackMeetProviderRequest,
} from '../../live-assistant/server/meet-ai-routing';
import { resolveRoomAiPayer } from '../../live-assistant/server/meet-ai-settings';
import { MeetCallAccessError } from '../lib/call-access';
import { encodeRoomCode } from '../lib/room-code';
import { readSearchWorkspaceNames } from './room-search-projects';
import {
  type FinalizePrivateMeetChat,
  type ObservedMeetUsage,
  withObservedUsage,
} from './chat-billing';
import { getMeetChatModel } from './chat-model';
import { privateChatBillingRequestId } from './private-chat-billing-receipt';
import { runMeetChatAttempt } from './meet-chat-attempt';

/** No room-service call or shared history: output is returned only to this requester. */
export async function answerPersonalMeetChat(
  actor: {
    userId: string;
    meeting: { id: string; ws_id: string; creator_id?: string; name?: string };
    scenario?: boolean;
  },
  input: {
    question: string;
    timezone: string;
    requestId?: string;
    attempt?: number;
    task?: 'chat' | 'summary';
    history: Array<{ body: string; assistant: boolean }>;
  },
  privateProvider?: {
    apiKey?: string;
    checkConsent: () => Promise<void>;
    allowPublicSearch?: () => Promise<boolean>;
    checkProgressConsent?: () => Promise<void>;
    timing?: AssistantTiming;
    stream?: AssistantStream;
    signal?: AbortSignal;
  },
  finalizePrivateChat?: FinalizePrivateMeetChat,
  legacyRoom = false
) {
  const contextBytes = new TextEncoder().encode(
    JSON.stringify({
      question: input.question,
      history: input.history.map((message) => ({
        ...message,
        body: message.body.slice(0, 1250),
      })),
    })
  ).byteLength;
  const inputBudget = 3 * (contextBytes + 6000) + 8192;
  const { userId, meeting } = actor;
  const scenario = MEETING_APP === 'parley' || actor.scenario === true;
  const payer = await resolveRoomAiPayer(meeting);
  const workspaceId = payer.workspaceId;
  const candidates =
    MEETING_APP === 'meet'
      ? await meetAiModelCandidates(payer, input.task ?? 'chat', inputBudget)
      : [await getMeetChatModel(workspaceId)];
  const searchAllowedByWorkspace = async () => {
    const admin = await createAdminClient({ noCookie: true });
    const workspaces = new Set([meeting.ws_id, workspaceId]);
    const allowed = await Promise.all(
      [...workspaces].map((id) => workspaceAllowsGoogleSearch(admin, id))
    );
    return allowed.every(Boolean);
  };
  const allowAutomaticSearch =
    !scenario &&
    MEETING_APP === 'meet' &&
    !!privateProvider?.allowPublicSearch &&
    !legacyRoom &&
    input.task !== 'summary' &&
    payer.sourceKind !== 'workspace_key' &&
    (await searchAllowedByWorkspace());
  const searchWorkspaceNames = allowAutomaticSearch
    ? await readSearchWorkspaceNames(
        await createAdminClient({ noCookie: true }),
        [meeting.ws_id, workspaceId]
      ).catch(() => undefined)
    : undefined;
  const automaticSearch = !scenario && !!searchWorkspaceNames;
  let outputStarted = false;
  const routed = await executeMeetAiCandidates(
    candidates,
    {
      feature: 'meet_private_chat',
      workspaceId,
      userId,
      meetingId: meeting.id,
      requestId: privateChatBillingRequestId(
        meeting.id,
        userId,
        input.requestId ?? crypto.randomUUID(),
        input.attempt
      ),
      environmentKey: privateProvider?.apiKey,
      revalidatePayer: payer.revalidate,
      outputStarted: () => outputStarted,
      workspaceKey: payer.sourceKind === 'workspace_key',
    },
    async ({ model, credential, requestId, candidate }) =>
      runMeetChatAttempt(
        {
          userId,
          workspaceId,
          model,
          credential,
          meetingId: meeting.id,
          requestId,
          privateChat: true,
          ...(scenario && MEETING_APP === 'meet'
            ? { activity: 'scenario' as const }
            : {}),
          finalizePrivateChat,
          candidate,
          inputBudget,
          allowSearch:
            !scenario && automaticSearch && credential.billing === 'credits',
          legacyPrivateChat: legacyRoom,
          onReserved: privateProvider?.stream?.open,
          timing: privateProvider?.timing,
        },
        async (cap, allowSearch, checkpoint) => {
          await privateProvider?.checkConsent();
          privateProvider?.signal?.throwIfAborted();
          const lifecycle = privateProvider?.signal
            ? watchPrivateAssistantLifecycle(
                privateProvider.signal,
                privateProvider.checkConsent
              )
            : undefined;
          let observed: ObservedMeetUsage | undefined;
          const tracked = trackMeetProviderRequest(
            credential.providerOptions.fetch
          );
          const result = await answerMeetChat(
            input.history.map((message) => ({
              ...message,
              displayName: message.assistant ? 'Mira' : 'You',
            })),
            cap,
            input.question,
            model,
            {
              title: 'Personal conversation',
              observedAt: new Date().toISOString(),
              timezone: input.timezone,
              participantCount: 1,
              deviceCount: 1,
              participants: [],
            },
            {
              audience: 'private',
              inputTokenBudget: inputBudget,
              usageCheckpoint: checkpoint,
              signal: lifecycle?.signal,
              automaticSearch,
              ...(automaticSearch
                ? {
                    searchPrivacy: {
                      identifiers: [
                        meeting.id,
                        encodeRoomCode(meeting.id),
                        meeting.ws_id,
                        workspaceId,
                      ],
                      workspaces: searchWorkspaceNames,
                      phrases: meeting.name ? [meeting.name] : [],
                    },
                  }
                : {}),
              beforeSearch: scenario
                ? async () => false
                : async () => {
                    if (!(await searchAllowedByWorkspace())) return false;
                    return (
                      (await privateProvider?.allowPublicSearch?.()) === true
                    );
                  },
              onStreamFailure: (usage) => {
                observed = usage;
              },
              recordTiming: privateProvider?.timing?.record,
              onProgress:
                checkpoint && privateProvider?.stream
                  ? (event) => {
                      if (event.type !== 'reasoning_summary')
                        outputStarted = true;
                      privateProvider.stream?.emit(event);
                    }
                  : undefined,
              authorizeSegment: checkpoint
                ? privateProvider?.checkProgressConsent
                : undefined,
              provider: {
                ...credential.providerOptions,
                fetch: tracked.fetch,
                signal: tracked.signal,
              },
              allowSearch: !scenario && allowSearch,
            }
          )
            .catch((error: unknown) => {
              const abortReason = lifecycle?.signal.reason;
              const failure =
                error instanceof MeetCallAccessError
                  ? error
                  : abortReason instanceof MeetCallAccessError
                    ? abortReason
                    : meetProviderFailure(
                        error,
                        tracked.beforeOutput(),
                        tracked.dispatchUncertain(),
                        tracked.confirmedNoCharge()
                      );
              // A broker-proven non-dispatch or zero-charge rejection can
              // close the open step. An SDK usage placeholder is not evidence.
              const measured =
                tracked.confirmedNoCharge() &&
                observed?.usage.available === false &&
                observed.searchCount === 0
                  ? undefined
                  : observed;
              throw withObservedUsage(failure, measured);
            })
            .finally(() => lifecycle?.dispose());
          if (result.finishReason === 'content-filter')
            throw withObservedUsage(
              new MeetCallAccessError(
                422,
                'Private Mira response was blocked by the content filter',
                'MIRA_PRIVATE_CONTENT_FILTERED'
              ),
              result
            );
          if (!result.text.trim())
            throw withObservedUsage(
              result.finishReason === 'length'
                ? new MeetCallAccessError(
                    422,
                    'Private Mira reached its output limit',
                    'MIRA_PRIVATE_OUTPUT_LIMIT'
                  )
                : new MeetCallAccessError(
                    502,
                    'Private Mira provider returned no answer',
                    'MIRA_PRIVATE_PROVIDER_FAILED'
                  ),
              result
            );
          return result;
        }
      )
  );
  return {
    text: routed.result.text.slice(0, 16000),
    ...(routed.result.grounding ? { grounding: routed.result.grounding } : {}),
    ...(routed.notices || routed.result.searchIssue
      ? {
          notices: [
            ...(routed.notices ?? []),
            ...(routed.result.searchIssue ? [routed.result.searchIssue] : []),
          ],
        }
      : {}),
    ...(routed.providerWarning
      ? { providerWarning: routed.providerWarning }
      : {}),
  };
}
