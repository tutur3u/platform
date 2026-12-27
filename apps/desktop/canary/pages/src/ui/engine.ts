import { ApiError } from './api';

type Answer = { ok: true; value: unknown } | { ok: false; status: number; code: string };
declare global {
  interface Window {
    /** Lumen's engine, through the fixed table of the app. */
    readonly lumenEngine?: { call(number: number, name: string, values: unknown): Promise<Answer>; stop(number: number): void };
  }
}

/** The app takes this many at once. The rest wait here. */
const MOST = 12;
let running = 0;
let last = 0;
const waiting: (() => void)[] = [];

/** Asks Lumen's engine. Throws `ApiError` with the short code of the app. While no engine is connected, that is `offline`. */
export async function call<Value>(name: string, values: object = {}, signal?: AbortSignal): Promise<Value> {
  const side = window.lumenEngine;
  if (!side) throw new ApiError('offline');
  if (running >= MOST) await new Promise<void>((resolve) => waiting.push(resolve));
  else running += 1;
  last += 1;
  const number = last;
  const stop = () => side.stop(number);
  try {
    signal?.throwIfAborted();
    signal?.addEventListener('abort', stop, { once: true });
    const answer = await side.call(number, name, values);
    signal?.throwIfAborted();
    if (!answer.ok) throw new ApiError(answer.code);
    return answer.value as Value;
  } finally {
    signal?.removeEventListener('abort', stop);
    const next = waiting.shift();
    if (next) next();
    else running -= 1;
  }
}
