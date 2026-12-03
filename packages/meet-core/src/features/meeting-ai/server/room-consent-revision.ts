import 'server-only';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { MeetAiError } from './access';

/** Only an absent function counts as missing; any other error is a failure. */
const missingRpc = (error: { code?: string } | null) =>
  error?.code === '42883' || error?.code === 'PGRST202';

/**
 * Records the room capture revision for the legacy session. A newer revision
 * replaces an older one and an older one never wins. Postgres stores the
 * number the worker read; it does not read the Durable Object.
 * Returns `missing` when this database does not have the function yet, and
 * throws a retryable 503 for any other failure.
 */
export async function publishMeetRoomConsentRevision(input: {
  meetingId?: string;
  sessionId?: string;
  revision: number | undefined;
}): Promise<'noted' | 'missing'> {
  if (input.revision == null || !Number.isInteger(input.revision))
    return 'missing';
  const db = await createAdminClient({ noCookie: true });
  let sessionId = input.sessionId;
  if (!sessionId && input.meetingId) {
    const session = await db
      .from('meet_ai_sessions')
      .select('id')
      .eq('meeting_id', input.meetingId)
      .is('ended_at', null)
      .maybeSingle();
    if (session.error)
      throw new MeetAiError(503, 'Meeting room is unavailable');
    sessionId = session.data?.id;
  }
  if (!sessionId) return 'noted';
  const noted = await db.rpc('note_meet_ai_room_consent_revision', {
    p_session_id: sessionId,
    p_revision: input.revision,
  });
  if (missingRpc(noted.error)) return 'missing';
  if (noted.error) throw new MeetAiError(503, 'Meeting room is unavailable');
  return 'noted';
}

/**
 * Closes legacy chunk completion for the meeting's open sessions before a
 * participant's withdrawal reaches the room. Call it before the room change:
 * a completion that commits after it is refused, so no transcript text from
 * before the withdrawal can be stored once the withdrawal is acknowledged.
 */
export async function fenceMeetRoomWithdrawal(meetingId: string) {
  const db = await createAdminClient({ noCookie: true });
  const fenced = await db.rpc('fence_meet_ai_room_withdrawal', {
    p_meeting_id: meetingId,
  });
  if (fenced.error && !missingRpc(fenced.error))
    throw new MeetAiError(503, 'Meeting room is unavailable');
}

/**
 * Runs the withdrawal fence without blocking the withdrawal itself: a
 * participant can always pause the transcript. A failed fence is logged.
 */
export async function fenceMeetRoomWithdrawalBestEffort(meetingId: string) {
  try {
    await fenceMeetRoomWithdrawal(meetingId);
  } catch {
    console.warn('[meet-ai] room withdrawal fence was not recorded');
  }
}

export const roomConsentRpcMissing = missingRpc;
