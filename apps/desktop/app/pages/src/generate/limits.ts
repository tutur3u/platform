import type { Generator } from './types';
import { LumenError } from '../errors';

export const GENERATION_LIMITS = {
  count: 50,
  instruction: 4_000,
  timeoutMs: 120_000,
  /** A model on this computer may have to load first, and reads and reasons more slowly. */
  localTimeoutMs: 600_000,
  /** How long a run waits for its key (keychain, a removal being finished) before it gives up. */
  readinessMs: 10_000,
  /** How long it waits while the system asks the person for the key. Shorter than the server keeps a silent request open. */
  answerMs: 150_000,
  /** How long the provider list waits for each provider's readiness before reporting it as still being checked. */
  readyCheckMs: 1_000,
} as const;

/** A key that could not be got in time, or whose request was cancelled. Nothing was sent. */
export const keyUnavailable = () =>
  new LumenError(
    'key_unavailable',
    503,
    'The key could not be read in time, for example while the system keychain waits for an answer or a removal of ' +
      'the key is being finished. Nothing was sent. Try again.'
  );

/**
 * Settles with `work`, or rejects with `key_unavailable` after `ms` or when `signal`
 * aborts. `work` itself cannot be cancelled: it goes on, and whatever it holds,
 * such as the key file lock during a keychain call, stays held until it settles.
 * While `reading` says that the key is being read, the person gets longer to answer the system.
 */
export async function withinBound<T>(work: Promise<T>, ms: number, signal?: AbortSignal, reading?: () => boolean): Promise<T> {
  work.catch(() => {});
  const started = performance.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  const stop = new Promise<never>((_, reject) => {
    const check = () => {
      if (reading?.() && performance.now() - started < GENERATION_LIMITS.answerMs) timer = setTimeout(check, 500);
      else reject(keyUnavailable());
    };
    timer = setTimeout(check, ms);
    onAbort = () => reject(keyUnavailable());
    if (signal?.aborted) onAbort();
    else signal?.addEventListener('abort', onAbort, { once: true });
  });
  try {
    return await Promise.race([work, stop]);
  } finally {
    clearTimeout(timer);
    if (onAbort) signal?.removeEventListener('abort', onAbort);
  }
}

/** An answer that looks things up takes several requests, so it gets twice the time. */
export const deadline = (generator: Generator, times = 1) =>
  AbortSignal.timeout(times * (generator.local ? GENERATION_LIMITS.localTimeoutMs : GENERATION_LIMITS.timeoutMs));
