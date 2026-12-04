import 'server-only';
import type { MeetAiRefusal } from '@tuturuuu/internal-api/meet-ai-refusal';
import { MeetCallAccessError } from '../../call/lib/call-access';
import { meetAiModelCandidates } from '../../live-assistant/server/meet-ai-model-choice';
import { executeMeetAiCandidates } from '../../live-assistant/server/meet-ai-routing';
import type { resolveRoomAiPayer } from '../../live-assistant/server/meet-ai-settings';
import { MeetAiError } from './access';
import { generateBilledMeetArtifact } from './artifact-billing';
import { admitMeetCredits, transcriptRefusalViewer } from './credit-admission';

export type RoutedMeetNotes = Awaited<
  ReturnType<typeof generateBilledMeetArtifact>
> & {
  notices?: string[];
  providerWarning?: MeetAiRefusal;
};

export async function generateRoutedMeetNotes(
  input: {
    transcript: string;
    meetingStartedAt?: string;
    timezone?: string;
    language?: 'en' | 'vi';
  },
  actor: {
    userId: string;
    meetingId: string;
    attemptId: string;
    hostingWorkspaceId: string;
  },
  payer: Awaited<ReturnType<typeof resolveRoomAiPayer>>,
  /**
   * Rechecks consent immediately before each candidate's provider dispatch,
   * fallbacks included. A refusal settles that run at zero credits and ends
   * the candidate chain.
   */
  hooks: { beforeProvider: () => Promise<void> }
): Promise<RoutedMeetNotes> {
  try {
    const models = await meetAiModelCandidates(
      payer,
      'transcription_notes',
      new TextEncoder().encode(input.transcript).byteLength + 2048
    );
    const { result, ...feedback } = await executeMeetAiCandidates(
      models,
      {
        feature: 'meet_notes',
        workspaceId: payer.workspaceId,
        revalidatePayer: payer.revalidate,
        workspaceKey: payer.sourceKind === 'workspace_key',
        userId: actor.userId,
        meetingId: actor.meetingId,
        requestId: actor.attemptId,
      },
      async ({ credential, model, requestId }) => {
        const admission = await admitMeetCredits(
          actor.userId,
          actor.meetingId,
          payer.workspaceId,
          'notes',
          { model, credential }
        );
        return generateBilledMeetArtifact(
          input,
          { ...actor, attemptId: requestId },
          admission,
          { beforeProvider: hooks.beforeProvider }
        );
      }
    );
    return { ...result, ...feedback };
  } catch (cause) {
    if (!(cause instanceof MeetCallAccessError)) throw cause;
    const viewer = await transcriptRefusalViewer(
      actor.userId,
      actor.meetingId,
      actor.hostingWorkspaceId
    );
    throw new MeetAiError(
      cause.status,
      cause.message,
      cause.code,
      undefined,
      {
        ...viewer,
        workspaceId: actor.hostingWorkspaceId,
        payerWorkspaceId: payer.workspaceId,
      },
      undefined,
      cause.meetAiProviderTemporary
    );
  }
}
