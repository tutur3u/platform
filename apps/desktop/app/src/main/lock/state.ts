/**
 * Whether the app is locked: one answer for all of it. Only `app-lock.ts`
 * changes it. A page never opens the app, and has no call that says whether it is
 * locked. The settings can ask for another choice, as the menu does, and lock
 * it at once (`table.ts`).
 */
let locked = false;
/** Counts the locks. What was asked before the last one no longer counts. */
let turn = 0;
const listeners = new Set<() => void>();
/** Questions that are open now. They must not stay over a locked window. */
const open = new Set<AbortController>();

export const isLocked = (): boolean => locked;
export const lockTurn = (): number => turn;

export function setLocked(next: boolean): void {
  const changes = next !== locked;
  if (next) turn += 1;
  locked = next;
  if (next) for (const question of [...open]) question.abort();
  if (changes) tellLockNews();
}

/** Runs at each lock and unlock, and when the lock page has other news. */
export function onLockNews(run: () => void): () => void {
  listeners.add(run);
  return () => listeners.delete(run);
}

export function tellLockNews(): void {
  for (const run of [...listeners])
    try {
      run();
    } catch {
      // One fault must not leave another part of the app uncovered.
      console.error('[lock] A part of the app did not follow the lock');
    }
}

/** The app waits for an answer to a question in a box of its own. */
export const hasQuestion = (): boolean => open.size > 0;

let heldUp: (ms: number) => void = () => {};
/** Hears for how long a box has just held up the whole app, lock included. */
export function onHeldUp(run: (ms: number) => void): void {
  heldUp = run;
}

/** Resolves at once, or as soon as somebody has unlocked the app. */
export async function whenOpen(): Promise<void> {
  while (locked)
    await new Promise<void>((resolve) => {
      const stop = onLockNews(() => {
        if (locked) return;
        stop();
        resolve();
      });
    });
}

/**
 * Asks a question. If the app is locked, or was locked before the answer, the
 * answer is `otherwise`: it may come from somebody else by then.
 */
export async function whileOpen<T>(
  ask: (signal: AbortSignal) => Promise<T>,
  otherwise: T
): Promise<T> {
  if (locked) return otherwise;
  const question = new AbortController();
  const asked = turn;
  open.add(question);
  try {
    const answer = await ask(question.signal);
    return !locked && turn === asked ? answer : otherwise;
  } finally {
    open.delete(question);
  }
}

/**
 * The same for a question that can't wait, such as one of a page that is about
 * to leave. The app stands still, so it can only lock after the answer. Use
 * `whileOpen` wherever something can wait.
 */
export function whileOpenNow<T>(ask: () => T, otherwise: T): T {
  if (locked) return otherwise;
  const asked = turn;
  const day = Date.now();
  const run = performance.now();
  const answer = ask();
  // One clock may stand still while the Mac sleeps, and the other can be set.
  heldUp(Math.max(Date.now() - day, performance.now() - run));
  return !locked && turn === asked ? answer : otherwise;
}
