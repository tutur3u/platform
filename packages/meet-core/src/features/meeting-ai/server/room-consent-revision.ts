import 'server-only';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { MeetAiError } from './access';

/** Only an absent function counts as missing; any other error is a failure. */
const missingRpc = (error: { code?: string } | null) =>
  error?.code === '42883' || error?.code === 'PGRST202';

/** A retryable failure that carries the database error code for logs only. */
const unavailable = (code: string | undefined) =>
  Object.assign(new MeetAiError(503, 'Meeting room is unavailable'), {
    cause: code ?? 'unknown',
  });

/** The error class or database code of a failure, never its content. */
const failureCode = (error: unknown) =>
  error instanceof Error
    ? typeof error.cause === 'string'
      ? error.cause
      : error.name
    : 'unknown';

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
  signal?: AbortSignal;
}): Promise<'noted' | 'missing'> {
  if (input.revision == null || !Number.isInteger(input.revision))
    return 'missing';
  const db = await createAdminClient({ noCookie: true });
  let sessionId = input.sessionId;
  if (!sessionId && input.meetingId) {
    sessionId = (await openSession(input.meetingId, input.signal)) ?? undefined;
  }
  if (!sessionId) return 'noted';
  let note = db.rpc('note_meet_ai_room_consent_revision', {
    p_session_id: sessionId,
    p_revision: input.revision,
  });
  if (input.signal) note = note.abortSignal(input.signal);
  const noted = await note;
  if (missingRpc(noted.error)) return 'missing';
  if (noted.error) throw unavailable(noted.error.code);
  return 'noted';
}

/** The meeting's open session id, or null when none is open. */
async function openSession(meetingId: string, signal?: AbortSignal) {
  const db = await createAdminClient({ noCookie: true });
  let query = db
    .from('meet_ai_sessions')
    .select('id')
    .eq('meeting_id', meetingId)
    .is('ended_at', null);
  if (signal) query = query.abortSignal(signal);
  const session = await query.maybeSingle();
  if (session.error) throw unavailable(session.error.code);
  return session.data?.id ?? null;
}

/**
 * How long a legacy completion may take to commit after its last room read.
 * The database refuses the completion once its clock passes the deadline.
 */
export const MEET_ROOM_COMMIT_WINDOW_MS = 10_000;
/**
 * Allowance for the worker clock running ahead of the database clock. The
 * withdrawal wait is safe while the skew stays below it, which relies on
 * synchronized host clocks. The database refuses a deadline further ahead
 * than the window plus this margin only as a tripwire for gross skew.
 */
const COMMIT_CLOCK_MARGIN_MS = 2_000;
const WITHDRAWAL_WRITE_ATTEMPTS = 3;
/** Each database call on the withdrawal path is abandoned after this. */
const WITHDRAWAL_ATTEMPT_MS = 1_500;
/** Total time one withdrawal write may take, retries included. */
const WITHDRAWAL_WRITE_BUDGET_MS = 3_000;

const pause = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Runs one database call with an abort after `ms`. A call that ignores the
 * abort is abandoned, so the withdrawal never waits on it.
 */
async function bounded<T>(
  ms: number,
  run: (signal: AbortSignal) => PromiseLike<T>
) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(Object.assign(new Error('timed out'), { cause: 'timeout' }));
    }, ms);
  });
  try {
    return await Promise.race([
      Promise.resolve(run(controller.signal)),
      timeout,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** Bounded attempts, each aborted after its limit, within one total budget. */
async function withRetry<T>(run: (signal: AbortSignal) => PromiseLike<T>) {
  const deadline = Date.now() + WITHDRAWAL_WRITE_BUDGET_MS;
  for (let attempt = 1; ; attempt++) {
    try {
      return await bounded(
        Math.max(0, Math.min(WITHDRAWAL_ATTEMPT_MS, deadline - Date.now())),
        run
      );
    } catch (error) {
      const wait = 100 * 3 ** (attempt - 1);
      if (attempt >= WITHDRAWAL_WRITE_ATTEMPTS || deadline - Date.now() <= wait)
        throw error;
      await pause(wait);
    }
  }
}

/**
 * Closes legacy chunk completion for the meeting's open sessions before a
 * participant's withdrawal reaches the room. A completion that commits after
 * it is refused. Returns the fenced session ids, or `missing` when this
 * database has no fence yet; that database has no fenced completion either,
 * so nothing can be stored.
 */
export async function fenceMeetRoomWithdrawal(
  meetingId: string,
  signal?: AbortSignal
) {
  const db = await createAdminClient({ noCookie: true });
  let call = db.rpc('fence_meet_ai_room_withdrawal', {
    p_meeting_id: meetingId,
  });
  if (signal) call = call.abortSignal(signal);
  const fenced = await call;
  if (missingRpc(fenced.error)) return 'missing' as const;
  if (fenced.error) throw unavailable(fenced.error.code);
  // Untyped: anything other than a list of ids covers no session.
  const ids: unknown = fenced.data;
  return Array.isArray(ids)
    ? ids.filter((id): id is string => typeof id === 'string')
    : [];
}

/**
 * What a withdrawal fence covers: every completion (`all`, a database
 * without fenced completion), the listed sessions, or nothing (`null`).
 */
export type MeetRoomWithdrawalFence = 'all' | readonly string[] | null;

/**
 * First step of a transcript Decline or Mira Off, before the room changes.
 * The fence write is bounded in attempts and time and never blocks the
 * withdrawal. A repeated withdrawal fences again rather than wait on a room
 * read first; it costs only legacy transcript availability.
 */
export async function beginMeetRoomWithdrawal(
  meetingId: string
): Promise<MeetRoomWithdrawalFence> {
  try {
    const fenced = await withRetry((signal) =>
      fenceMeetRoomWithdrawal(meetingId, signal)
    );
    return fenced === 'missing' ? 'all' : fenced;
  } catch (error) {
    console.warn('[meet-ai] room withdrawal fence was not recorded', {
      code: failureCode(error),
    });
    return null;
  }
}

/**
 * Last step of a withdrawal, after the room changed. It records the room
 * revision that follows the withdrawal on the open legacy session, bounded
 * like the fence; a completion that read the room earlier carries an older
 * revision and is refused under the session lock. When that revision was
 * not recorded and the fence does not cover the open session, including a
 * session opened after the fence, the withdrawal waits out the commit window
 * before it is acknowledged, so a completion that read the room earlier has
 * passed its deadline and is refused. A missing fence alone does not skip
 * the note: a stale API schema cache can report the fence missing while
 * completions still reach the database.
 */
export async function settleMeetRoomWithdrawal(input: {
  meetingId: string;
  fence: MeetRoomWithdrawalFence;
  revision: number | undefined;
}) {
  let sessionId: string | null | undefined;
  try {
    sessionId = await withRetry((signal) =>
      openSession(input.meetingId, signal)
    );
  } catch (error) {
    console.warn('[meet-ai] room withdrawal session was not read', {
      code: failureCode(error),
    });
  }
  // With no open session, every completion is refused as ended.
  if (sessionId === null) return;
  if (sessionId) {
    const id = sessionId;
    try {
      const noted = await withRetry((signal) =>
        publishMeetRoomConsentRevision({
          sessionId: id,
          revision: input.revision,
          signal,
        })
      );
      if (noted === 'noted') return;
      // Neither the fence nor the note exists: this database has no fenced
      // completion, so nothing can be stored.
      if (
        noted === 'missing' &&
        input.fence === 'all' &&
        Number.isInteger(input.revision)
      )
        return;
    } catch (error) {
      console.warn('[meet-ai] room withdrawal revision was not recorded', {
        code: failureCode(error),
      });
    }
    if (Array.isArray(input.fence) && input.fence.includes(id)) return;
  }
  console.warn(
    '[meet-ai] room withdrawal was not recorded; waiting out the commit window'
  );
  await pause(MEET_ROOM_COMMIT_WINDOW_MS + COMMIT_CLOCK_MARGIN_MS);
}

/**
 * Records the room revision after a change that is not a withdrawal. One
 * bounded attempt; a failure is logged and never blocks the change.
 */
export async function recordMeetRoomConsentRevision(input: {
  meetingId: string;
  revision: number | undefined;
}) {
  try {
    await bounded(WITHDRAWAL_ATTEMPT_MS, (signal) =>
      publishMeetRoomConsentRevision({ ...input, signal })
    );
  } catch (error) {
    console.warn('[meet-ai] room consent revision was not recorded', {
      code: failureCode(error),
    });
  }
}

export const roomConsentRpcMissing = missingRpc;
