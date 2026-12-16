import 'server-only';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { MeetAiError } from './access';
import {
  readMeetRoomTranscriptSession,
  recordMeetTranscriptSession,
} from './transcript-fence';

/** A session this young may still be on its way into the room. */
export const LEGACY_SESSION_SETTLE_MS = 30_000;

const alreadyRunning = () =>
  new MeetAiError(409, 'A transcription session is already running');

/**
 * Closes the meeting's open room-capture session when it can no longer be
 * recording, so it does not block every later Start.
 *
 * - The room no longer shows it: it ended with the room or its close was
 *   lost. It is closed.
 * - The room shows it as the caller's own session: the caller reloaded or
 *   lost the page that ran it. Its room record and row are closed, so a new
 *   session starts and asks everyone again.
 * - The room shows it as another host's session, or it is still settling:
 *   it keeps running and the Start is refused.
 *
 * Closing sets ended_at only, so the session's saved speech stays available
 * to its own finish and notes. Returns true when a session was closed.
 */
export async function closeOrphanedLegacySession(input: {
  db: TypedSupabaseClient;
  meetingId: string;
  actorId: string;
  now?: number;
}) {
  const { db, meetingId, actorId } = input;
  const now = input.now ?? Date.now();
  const { data: open, error } = await db
    .from('meet_ai_sessions')
    .select('id, user_id, protocol, created_at')
    .eq('meeting_id', meetingId)
    .is('ended_at', null)
    .maybeSingle();
  if (error) throw new MeetAiError(500, 'Session lookup failed');
  if (!open || open.protocol === 'self_v1') throw alreadyRunning();
  if (now - Date.parse(open.created_at) < LEGACY_SESSION_SETTLE_MS)
    throw alreadyRunning();
  const recorded = await readMeetRoomTranscriptSession({ meetingId, actorId });
  if (recorded?.sessionId === open.id) {
    if (open.user_id !== actorId) throw alreadyRunning();
    // The room record closes first, so participants see Off before the row
    // ends. A failed close refuses the Start rather than leave it showing.
    await recordMeetTranscriptSession({
      meetingId,
      actorId,
      sessionId: open.id,
      active: false,
    });
  }
  const closed = await db
    .from('meet_ai_sessions')
    .update({ ended_at: new Date(now).toISOString() })
    .eq('id', open.id)
    .is('ended_at', null);
  if (closed.error) throw new MeetAiError(500, 'Could not start transcription');
  return true;
}
