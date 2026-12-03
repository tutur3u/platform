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
 * How long a legacy completion may take to commit after its last room read.
 * The database refuses the completion once its clock passes the deadline.
 */
export const MEET_ROOM_COMMIT_WINDOW_MS = 10_000;
/** Allowance for clock skew between the worker and the database. */
const COMMIT_CLOCK_MARGIN_MS = 2_000;
const WITHDRAWAL_WRITE_ATTEMPTS = 3;

const pause = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

async function withRetry<T>(run: () => Promise<T>) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      if (attempt >= WITHDRAWAL_WRITE_ATTEMPTS) throw error;
      await pause(100 * 3 ** (attempt - 1));
    }
  }
}

/**
 * Closes legacy chunk completion for the meeting's open sessions before a
 * participant's withdrawal reaches the room. A completion that commits after
 * it is refused. Returns `missing` when this database has no fence yet; that
 * database has no fenced completion either, so nothing can be stored.
 */
export async function fenceMeetRoomWithdrawal(meetingId: string) {
  const db = await createAdminClient({ noCookie: true });
  const fenced = await db.rpc('fence_meet_ai_room_withdrawal', {
    p_meeting_id: meetingId,
  });
  if (missingRpc(fenced.error)) return 'missing' as const;
  if (fenced.error) throw new MeetAiError(503, 'Meeting room is unavailable');
  return 'fenced' as const;
}

/**
 * First step of a transcript Decline or Mira Off, before the room changes.
 * The fence is retried a bounded number of times and never blocks the
 * withdrawal. Returns whether completions are already refused.
 */
export async function beginMeetRoomWithdrawal(meetingId: string) {
  try {
    await withRetry(() => fenceMeetRoomWithdrawal(meetingId));
    return true;
  } catch {
    console.warn('[meet-ai] room withdrawal fence was not recorded');
    return false;
  }
}

/**
 * Last step of a withdrawal, after the room changed. It records the room
 * revision that follows the withdrawal, retried a bounded number of times;
 * a completion that read the room earlier carries an older revision and is
 * refused under the session lock. When neither the fence nor that revision
 * was recorded, the withdrawal waits out the commit window before it is
 * acknowledged, so a completion that read the room earlier has passed its
 * deadline and is refused.
 */
export async function settleMeetRoomWithdrawal(input: {
  meetingId: string;
  fenced: boolean;
  revision: number | undefined;
}) {
  let noted = false;
  try {
    noted =
      (await withRetry(() =>
        publishMeetRoomConsentRevision({
          meetingId: input.meetingId,
          revision: input.revision,
        })
      )) === 'noted';
  } catch {
    noted = false;
  }
  if (noted || input.fenced) return;
  console.warn(
    '[meet-ai] room withdrawal was not recorded; waiting out the commit window'
  );
  await pause(MEET_ROOM_COMMIT_WINDOW_MS + COMMIT_CLOCK_MARGIN_MS);
}

export const roomConsentRpcMissing = missingRpc;
