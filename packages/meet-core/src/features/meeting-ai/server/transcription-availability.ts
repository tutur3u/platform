import 'server-only';
import { MEETING_APP } from '../../../runtime';
import { readStoredMeetAiWorkspaceOptIn } from '../../live-assistant/server/workspace-acceptance';
import { passesMeetAiOperatorControls, meetAiGateEnv } from './workspace-gate';

/** Why the meeting transcript and notes cannot run; shown to the viewer. */
export type MeetTranscriptUnavailableReason =
  /** A Tuturuuu deployment or security switch keeps it off everywhere. */
  | 'disabled'
  /** The workspace is protected, denylisted or not admitted by the gate. */
  | 'workspace'
  /** The workspace owner has not confirmed the 18+ audience setting. */
  | 'audience'
  /** The availability check itself failed; retrying can help. */
  | 'error';

export type MeetTranscriptAvailability =
  | { available: true }
  | {
      available: false;
      reason: MeetTranscriptUnavailableReason;
      code?: string;
    };

/** Stored workspace acceptance is required for room-wide transcripts and notes. */
export async function readMeetTranscriptionAvailability(
  wsId: string
): Promise<MeetTranscriptAvailability> {
  if (MEETING_APP !== 'meet') return { available: false, reason: 'disabled' };
  const env = await meetAiGateEnv();
  const disabled = env ? Reflect.get(env, 'MEET_AI_DISABLED') : undefined;
  if (disabled !== 'false' && disabled !== '0')
    return { available: false, reason: 'disabled' };
  if (!passesMeetAiOperatorControls(wsId, env))
    return { available: false, reason: 'workspace' };
  switch (await readStoredMeetAiWorkspaceOptIn(wsId)) {
    case 'accepted':
      return { available: true };
    case 'owner_must_enable':
      return {
        available: false,
        reason: 'audience',
        code: 'owner_must_enable',
      };
    case 'terms_required':
      return { available: false, reason: 'audience', code: 'terms_required' };
    case 'unreadable':
      return {
        available: false,
        reason: 'error',
        code: 'temporary_error_retry',
      };
  }
}
