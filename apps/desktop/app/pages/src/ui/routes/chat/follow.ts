import type { SoFar } from './types';

/** How often an answer is asked for again when nothing came back, and how long to wait before that. */
const TRIES = 5;
const WAIT_MS = 400;

/** No room for another call right now. The answer itself goes on. */
const PASSING = new Set(['busy', 'timeout']);

const codeOf = (error: unknown) =>
  typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string' ? error.code : 'internal_error';

const rest = (ms: number, signal: AbortSignal) => new Promise<void>((resolve) => {
  const done = () => { clearTimeout(timer); signal.removeEventListener('abort', done); resolve(); };
  const timer = setTimeout(done, ms);
  signal.addEventListener('abort', done, { once: true });
});

/**
 * Shows an answer while it is written. Each round brings all of the text so far, so a round that is lost loses nothing.
 * Gives how it ended, or nothing when the page went away: the answer is then still written.
 */
export async function follow(
  next: (after: number) => Promise<SoFar>,
  show: (far: SoFar) => void,
  signal: AbortSignal,
  wait = WAIT_MS
): Promise<SoFar | undefined> {
  let last: SoFar = { change: 0, state: 'waiting', text: '' };
  let missed = 0;
  while (!signal.aborted) {
    try {
      const far = await next(last.change);
      if (signal.aborted) return undefined;
      missed = 0;
      // An older one can't take back what is shown.
      if (far.change < last.change) continue;
      last = far;
      show(far);
      if (far.state === 'done' || far.state === 'failed') return far;
    } catch (error) {
      if (signal.aborted) return undefined;
      const code = codeOf(error);
      missed += 1;
      if (!PASSING.has(code) || missed > TRIES) return { ...last, state: 'failed', code };
      await rest(wait * missed, signal);
    }
  }
  return undefined;
}
