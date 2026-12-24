import { ApiError } from '../api';

/** Waits for `ready`, but no longer than until `signal` ends. */
export const until = <T>(ready: Promise<T>, signal: AbortSignal) => new Promise<T>((resolve, reject) => {
  const stop = () => reject(new ApiError('cancelled'));
  ready.then((value) => { signal.removeEventListener('abort', stop); resolve(value); },
    (error) => { signal.removeEventListener('abort', stop); reject(error); });
  if (signal.aborted) return stop();
  signal.addEventListener('abort', stop, { once: true });
});
