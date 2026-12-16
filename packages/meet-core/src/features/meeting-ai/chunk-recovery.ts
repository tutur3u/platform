import {
  isTranscriptNotActive,
  meetingAiRequestFailure,
} from './request-failure';

/**
 * One upload attempt outlasts the server's provider budget (55 seconds) plus
 * admission and persistence, so a slow transcription settles instead of being
 * abandoned and sent again.
 */
export const MEET_CHUNK_ATTEMPT_MS = 75_000;

/** Retry the same chunk identity so lost responses cannot create duplicate charges. */
export async function recoverMeetChunk<T extends { status: string }>(
  upload: (signal: AbortSignal) => Promise<T>,
  options: {
    deadline: number;
    signal?: AbortSignal;
    onRetry: () => void;
    now?: () => number;
    wait?: (milliseconds: number) => Promise<void>;
  }
): Promise<T> {
  const now = options.now ?? Date.now;
  let attempt = 0;
  let retriedAuthentication = false;
  while (true) {
    options.signal?.throwIfAborted();
    const remaining = options.deadline - now();
    if (remaining <= 0) throw new Error('Transcription recovery timed out');
    const controller = new AbortController();
    const timeout = setTimeout(
      () => controller.abort(),
      Math.min(MEET_CHUNK_ATTEMPT_MS, remaining)
    );
    let retryAfterMs = 0;
    try {
      const signal = options.signal
        ? AbortSignal.any([controller.signal, options.signal])
        : controller.signal;
      const result = await abortableWait(upload(signal), signal);
      if (result.status === 'completed') return result;
    } catch (error) {
      const { status, code } = meetingAiRequestFailure(error);
      if (
        error &&
        typeof error === 'object' &&
        'retryAfter' in error &&
        typeof error.retryAfter === 'number' &&
        Number.isFinite(error.retryAfter)
      )
        retryAfterMs = Math.max(0, error.retryAfter * 1000);
      if (status === 401 && !retriedAuthentication) {
        // A fresh request goes through the app proxy's existing session refresh.
        retriedAuthentication = true;
      } else if (
        isTranscriptNotActive(error) ||
        code === 'MEET_AI_MODEL_UNAVAILABLE' ||
        (status !== null && status < 500 && status !== 408 && status !== 429)
      ) {
        throw error;
      }
    } finally {
      clearTimeout(timeout);
      options.signal?.throwIfAborted();
    }
    if (now() >= options.deadline)
      throw new Error('Transcription recovery timed out');
    options.onRetry();
    const delay = Math.min(
      Math.max(
        retryAfterMs,
        Math.min(1000 * 2 ** Math.min(attempt++, 4), 15_000)
      ),
      Math.max(0, options.deadline - now())
    );
    await (options.wait
      ? abortableWait(options.wait(delay), options.signal)
      : waitForRetry(delay, options.signal));
  }
}

function abortableWait<T>(wait: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return wait;
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    void wait
      .then(resolve, reject)
      .finally(() => signal.removeEventListener('abort', abort));
  });
}

function waitForRetry(ms: number, signal?: AbortSignal) {
  signal?.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', abort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', abort, { once: true });
  });
}
