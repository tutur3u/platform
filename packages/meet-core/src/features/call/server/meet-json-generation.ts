import 'server-only';
import { answerMeetChat } from '@tuturuuu/ai/meetings/chat';
import type { MeetChatModel } from '@tuturuuu/ai/meetings/chat-usage';
import { MEETING_APP } from '../../../runtime';
import { meetAiModelCandidates } from '../../live-assistant/server/meet-ai-model-choice';
import { meetProviderFailure } from '../../live-assistant/server/meet-ai-provider-failure';
import {
  executeMeetAiCandidates,
  trackMeetProviderRequest,
} from '../../live-assistant/server/meet-ai-routing';
import { resolveRoomAiPayer } from '../../live-assistant/server/meet-ai-settings';
import { getMeetChatModel } from './chat-model';
import { runMeetChatAttempt } from './meet-chat-attempt';
import { type ObservedMeetUsage, withObservedUsage } from './chat-billing';

/**
 * Wraps each attempt's provider fetch, for example in a room dispatch fence.
 * `withdrawn` names the refusal that stopped it, and `observed` the usage of
 * every response it saw, so a refused attempt still settles what it cost.
 */
export type MeetJsonProviderGuard = (
  upstream: typeof fetch,
  model: MeetChatModel,
  brokered: boolean
) => {
  fetch: typeof fetch;
  signal: AbortSignal;
  withdrawn: () => Error | undefined;
  observed: () => ObservedMeetUsage | null;
};

export async function generateMeetJson(
  actor: {
    userId: string;
    meeting: { id: string; ws_id: string; creator_id?: string };
  },
  input: {
    prompt: string;
    title: string;
    task: 'chat' | 'summary';
    requestId?: string;
    outputBudget: number;
    environmentKey?: string;
    checkConsent: () => Promise<void>;
    guardProvider?: MeetJsonProviderGuard;
    acceptAnswer?: (text: string) => Promise<void>;
  }
) {
  const { userId, meeting } = actor;
  const payer = await resolveRoomAiPayer(meeting);
  const inputBudget =
    3 * (new TextEncoder().encode(input.prompt).byteLength + 6000);
  const candidates =
    MEETING_APP === 'meet'
      ? await meetAiModelCandidates(payer, input.task, inputBudget)
      : [await getMeetChatModel(payer.workspaceId)];
  return executeMeetAiCandidates(
    candidates,
    {
      feature: 'meet_private_chat',
      workspaceId: payer.workspaceId,
      userId,
      meetingId: meeting.id,
      requestId: input.requestId ?? crypto.randomUUID(),
      environmentKey: input.environmentKey,
      revalidatePayer: payer.revalidate,
      workspaceKey: payer.sourceKind === 'workspace_key',
    },
    ({ model, credential, requestId }) =>
      runMeetChatAttempt(
        {
          userId,
          workspaceId: payer.workspaceId,
          meetingId: meeting.id,
          requestId,
          inputBudget,
          outputBudget: input.outputBudget,
          privateChat: true,
          allowSearch: false,
          model,
          credential,
          acceptAnswer: input.acceptAnswer,
        },
        async (cap) => {
          await input.checkConsent();
          const tracked = trackMeetProviderRequest(
            credential.providerOptions.fetch
          );
          const brokered =
            credential.source === 'platform' ||
            credential.source === 'workspace';
          const guard = input.guardProvider?.(tracked.fetch, model, brokered);
          return answerMeetChat(
            [],
            cap,
            input.prompt,
            model,
            {
              title: input.title,
              observedAt: new Date().toISOString(),
              timezone: 'UTC',
              participantCount: 0,
              deviceCount: 0,
              participants: [],
            },
            {
              audience: 'private',
              provider: {
                ...credential.providerOptions,
                fetch: guard?.fetch ?? tracked.fetch,
                signal: guard
                  ? AbortSignal.any([tracked.signal, guard.signal])
                  : tracked.signal,
              },
              allowSearch: false,
              jsonOnly: true,
            }
          ).catch((cause: unknown) => {
            // A fence refusal is the answer, carrying what was spent.
            const withdrawn = guard?.withdrawn();
            if (withdrawn)
              throw withObservedUsage(withdrawn, guard?.observed());
            throw meetProviderFailure(
              cause,
              tracked.beforeOutput(),
              tracked.dispatchUncertain()
            );
          });
        }
      )
  );
}
