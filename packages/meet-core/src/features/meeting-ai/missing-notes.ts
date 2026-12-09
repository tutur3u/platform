/**
 * Post-call notes a host can still generate. A meeting can hold several
 * transcript sessions, and every ended session without completed notes is
 * covered by one "Generate missing notes" action rather than one button per
 * session.
 */
export const NOTES_RETRY_GRACE_MS = 120_000;

export interface MissingNotesSession {
  id: string;
  /** Session host; null once the host's profile is deleted. */
  user_id?: string | null;
  ended_at: string | null;
  notes_status: string;
  notes_started_at?: string | null;
}

/**
 * Ended sessions whose notes are not completed. In a closed room
 * ([closedRoomHost] is the viewer's account), the viewer's own session that
 * never ended counts too: its host left without finishing, and finishing it
 * ends it before the notes run.
 */
export function missingNotesSessions<T extends MissingNotesSession>(
  sessions: readonly T[],
  closedRoomHost?: string
): T[] {
  return sessions.filter(
    (session) =>
      session.notes_status !== 'completed' &&
      (!!session.ended_at ||
        (!!closedRoomHost && session.user_id === closedRoomHost))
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
  now: number,
  closedRoomHost?: string
): T[] {
  return missingNotesSessions(sessions, closedRoomHost).filter((session) =>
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
  finish: (sessionId: string) => Promise<unknown>,
  closedRoomHost?: string
) {
  for (const session of retryableNotesSessions(sessions, now, closedRoomHost))
    await finish(session.id);
}
