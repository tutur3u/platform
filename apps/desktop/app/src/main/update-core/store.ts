import { LIST_LIMIT, must, OFFER_LIMIT, UpdateFailed } from './offer.ts';
import { LARGEST } from './pieces.ts';

/**
 * A store only keeps files. It proves nothing, so whatever it answers is checked
 * against the signed offer by whoever asked.
 */
export type Store = {
  offer(signal: AbortSignal): Promise<Buffer>;
  list(hash: string, signal: AbortSignal): Promise<Buffer>;
  /** Packed. */
  piece(hash: string, signal: AbortSignal): Promise<Buffer>;
};

type Get = (
  url: string,
  init: {
    signal: AbortSignal;
    redirect: 'error';
    credentials: 'omit';
    cache: 'no-store';
  }
) => Promise<Response>;

/** Packing never makes a piece much larger. */
export const PACKED_LIMIT = LARGEST + 1024;
const SHORT_MS = 10_000;
const LONG_MS = 60_000;

/**
 * The address comes from the signed app. It is still held to our private
 * network, so a wrong value in a build can't send the app to the internet.
 */
export function storeAddress(value: unknown): string {
  must(typeof value === 'string' && URL.canParse(value), 'unknown');
  const url = new URL(value);
  must(
    url.protocol === 'https:' &&
      /^[a-z0-9-]+\.[a-z0-9-]+\.ts\.net$/.test(url.hostname) &&
      value === url.origin,
    'unknown'
  );
  return url.origin;
}

async function within(answer: Response, limit: number): Promise<Buffer> {
  const parts: Uint8Array[] = [];
  let size = 0;
  // Leaving this loop early also ends the request.
  for await (const part of answer.body ?? []) {
    size += part.length;
    must(size <= limit, 'server');
    parts.push(part);
  }
  return Buffer.concat(parts);
}

/** `origin` is one that `storeAddress` has accepted. */
export function httpStore(origin: string, get: Get): Store {
  const load = async (
    path: string,
    limit: number,
    ms: number,
    signal: AbortSignal
  ) => {
    let answer: Response;
    try {
      answer = await get(`${origin}/${path}`, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(ms)]),
        redirect: 'error',
        credentials: 'omit',
        cache: 'no-store',
      });
    } catch {
      throw new UpdateFailed('offline');
    }
    if (answer.status !== 200) {
      await answer.body?.cancel().catch(() => {});
      throw new UpdateFailed('server');
    }
    try {
      return await within(answer, limit);
    } catch (error) {
      throw error instanceof UpdateFailed ? error : new UpdateFailed('offline');
    }
  };
  return {
    offer: (signal) => load('offer', OFFER_LIMIT, SHORT_MS, signal),
    list: (hash, signal) => load(`lists/${hash}`, LIST_LIMIT, LONG_MS, signal),
    piece: (hash, signal) =>
      load(`pieces/${hash}`, PACKED_LIMIT, LONG_MS, signal),
  };
}
