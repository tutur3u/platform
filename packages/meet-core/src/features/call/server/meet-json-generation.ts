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
import { getMeetChatModel } from './chat-model';
import { runMeetChatAttempt } from './meet-chat-attempt';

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
        },
        async (cap) => {
          await input.checkConsent();
          const tracked = trackMeetProviderRequest(
            credential.providerOptions.fetch
          );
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
                fetch: tracked.fetch,
                signal: tracked.signal,
              },
              allowSearch: false,
              jsonOnly: true,
            }
          ).catch((cause: unknown) => {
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
