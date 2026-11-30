import 'server-only';
import { answerMeetChat } from '@tuturuuu/ai/meetings/chat';
import { MEETING_APP } from '../../../runtime';
import { meetAiModelCandidates } from '../../live-assistant/server/meet-ai-model-choice';
import { meetProviderFailure } from '../../live-assistant/server/meet-ai-provider-failure';
import {
  executeMeetAiCandidates,
  trackMeetProviderRequest,
} from '../../live-assistant/server/meet-ai-routing';
import { resolveRoomAiPayer } from '../../live-assistant/server/meet-ai-settings';
import { MeetCallAccessError } from '../lib/call-access';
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
    meeting: { id: string; ws_id: string; creator_id?: string };
  },
  input: {
    question: string;
    timezone: string;
    requestId?: string;
    task?: 'chat' | 'summary';
    history: Array<{ body: string; assistant: boolean }>;
  },
  privateProvider?: {
    apiKey?: string;
    checkConsent: () => Promise<void>;
    checkProgressConsent?: () => Promise<void>;
    timing?: AssistantTiming;
    stream?: AssistantStream;
    signal?: AbortSignal;
  },
  finalizePrivateChat?: FinalizePrivateMeetChat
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
  const payer = await resolveRoomAiPayer(meeting);
  const workspaceId = payer.workspaceId;
  const candidates =
    MEETING_APP === 'meet'
      ? await meetAiModelCandidates(payer, input.task ?? 'chat', inputBudget)
      : [await getMeetChatModel(workspaceId)];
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
          finalizePrivateChat,
          candidate,
          inputBudget,
          allowSearch: MEETING_APP !== 'parley',
        },
        async (cap, allowSearch) => {
          await privateProvider?.checkConsent();
          const tracked = trackMeetProviderRequest(
            credential.providerOptions.fetch
          );
          let observed: ObservedMeetUsage | undefined;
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
              provider: {
                ...credential.providerOptions,
                fetch: tracked.fetch,
                signal: tracked.signal,
              },
              allowSearch,
              beforeSearch: privateProvider?.checkConsent,
              onStreamFailure: (usage) => {
                observed = usage;
              },
            }
          ).catch((error: unknown) => {
            throw withObservedUsage(
              meetProviderFailure(error, tracked.beforeOutput(), tracked.dispatchUncertain()),
              observed
            );
          });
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
    ...(routed.notices ? { notices: routed.notices } : {}),
    ...(routed.providerWarning
      ? { providerWarning: routed.providerWarning }
      : {}),
  };
}
