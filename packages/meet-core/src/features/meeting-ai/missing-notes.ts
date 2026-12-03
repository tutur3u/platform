/**
 * Post-call notes a host can still generate. A meeting can hold several
 * transcript sessions, and every ended session without completed notes is
 * covered by one "Generate missing notes" action rather than one button per
 * session.
 */
export const NOTES_RETRY_GRACE_MS = 120_000;

export interface MissingNotesSession {
  id: string;
  ended_at: string | null;
  notes_status: string;
  notes_started_at?: string | null;
}

/** Ended sessions whose notes are not completed. */
export function missingNotesSessions<T extends MissingNotesSession>(
  sessions: readonly T[]
): T[] {
  return sessions.filter(
    (session) => !!session.ended_at && session.notes_status !== 'completed'
  );
}

/**
 * A session still generating notes is left alone until the grace period
 * passes, so a retry never races a run that may still finish.
 */
export function canRetryNotes(session: MissingNotesSession, now: number) {
  if (session.notes_status !== 'processing') return true;
  if (!session.notes_started_at) return false;
  const started = Date.parse(session.notes_started_at);
  return Number.isFinite(started) && now - started >= NOTES_RETRY_GRACE_MS;
}

/** Sessions the single action would generate notes for right now. */
export function retryableNotesSessions<T extends MissingNotesSession>(
  sessions: readonly T[],
  now: number
): T[] {
  return missingNotesSessions(sessions).filter((session) =>
    canRetryNotes(session, now)
  );
}

/**
 * Generates notes for every retryable session, one at a time: the notes
 * runtime refuses a second finish while one is in flight.
 */
export async function generateMissingNotes(
  sessions: readonly MissingNotesSession[],
  now: number,
  finish: (sessionId: string) => Promise<unknown>
) {
  for (const session of retryableNotesSessions(sessions, now))
    await finish(session.id);
}
