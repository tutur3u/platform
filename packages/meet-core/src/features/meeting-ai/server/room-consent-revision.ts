import 'server-only';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { MeetAiError } from './access';

const missingRpc = (error: { code?: string; message?: string } | null) =>
  error?.code === '42883' ||
  error?.code === 'PGRST202' ||
  (error?.message ?? '').includes('note_meet_ai_room_consent_revision') ||
  (error?.message ?? '').includes('complete_meet_ai_legacy_chunk');

/**
 * Records the room capture revision for the legacy session. A newer revision
 * replaces an older one and an older one never wins. Postgres stores the
 * number the worker read; it does not read the Durable Object.
 * Returns `missing` when this database does not have the function yet.
 */
export async function publishMeetRoomConsentRevision(input: {
  meetingId?: string;
  sessionId?: string;
  revision: number | undefined;
}): Promise<'noted' | 'missing'> {
  if (input.revision == null || !Number.isInteger(input.revision))
    return 'missing';
  try {
    const db = await createAdminClient({ noCookie: true });
    let sessionId = input.sessionId;
    if (!sessionId && input.meetingId) {
      const session = await db
        .from('meet_ai_sessions')
        .select('id')
        .eq('meeting_id', input.meetingId)
        .is('ended_at', null)
        .maybeSingle();
      if (session.error) {
        if (missingRpc(session.error)) return 'missing';
        throw new MeetAiError(503, 'Meeting room is unavailable');
      }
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
  } catch (error) {
    if (error instanceof MeetAiError) throw error;
    console.warn('[meet-ai] room consent revision was not recorded');
    return 'missing';
  }
}

export const roomConsentRpcMissing = missingRpc;
