import type { LiveActivitiesView } from '../activities-store';

type Room = {
  read: () => LiveActivitiesView;
  subscribe: (listener: () => void) => () => void;
  send: (command: {
    kind: 'assessment.status';
    status: 'closed';
    attemptId: string | null;
    from: 'open';
  }) => boolean;
};

export const CLOSE_ANSWERS_TIMEOUT_MS = 8_000;

/**
 * Closes answers on `attemptId` and settles once the room reports that same
 * attempt closed. Anything else rejects, so the caller keeps the activity
 * open: a refusal, a frame the socket would not take, no answer within the
 * timeout, or a different state taking its place (another attempt started by
 * a co-host, or the room emptied as the connection closed).
 */
export function closeAnswersAndConfirm(
  room: Room,
  attemptId: string | null,
  timeoutMs = CLOSE_ANSWERS_TIMEOUT_MS
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (
      !room.send({
        kind: 'assessment.status',
        status: 'closed',
        attemptId,
        from: 'open',
      })
    ) {
      reject(new Error('The room did not take the command'));
      return;
    }
    let done = false;
    const finish = (error?: Error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      unsubscribe();
      if (error) reject(error);
      else resolve();
    };
    const check = () => {
      const { snapshot, error } = room.read();
      const { assessment } = snapshot;
      if (assessment.attemptId !== attemptId)
        finish(new Error('Another attempt took its place'));
      else if (assessment.status === 'closed') finish();
      else if (assessment.status !== 'open')
        finish(new Error(`The attempt is ${assessment.status}`));
      else if (error) finish(new Error(error));
    };
    const timer = setTimeout(
      () => finish(new Error('The room did not confirm the stop')),
      timeoutMs
    );
    const unsubscribe = room.subscribe(check);
    check();
  });
}
