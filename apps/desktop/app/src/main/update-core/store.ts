import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import {
  LIST_LIMIT,
  must,
  type Offer,
  OFFER_LIMIT,
  readOffer,
  type Rule,
  UpdateFailed,
} from './offer.ts';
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

/**
 * A store in a folder of this Mac. Where a build is made and used on the same
 * Mac, nothing has to travel. It is trusted no more than one in the network.
 */
export function folderStore(folder: string): Store {
  const load = async (path: string, limit: number) => {
    let file;
    try {
      file = await open(
        join(folder, path),
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
      );
      const info = await file.stat();
      must(info.isFile() && info.size <= limit, 'server');
      const bytes = Buffer.alloc(info.size);
      const { bytesRead } = await file.read(bytes, 0, info.size, 0);
      must(bytesRead === info.size, 'server');
      return bytes;
    } catch {
      throw new UpdateFailed('server');
    } finally {
      await file?.close();
    }
  };
  return {
    offer: () => load('offer', OFFER_LIMIT),
    list: (hash) => load(`lists/${hash}`, LIST_LIMIT),
    piece: (hash) => load(`pieces/${hash}`, PACKED_LIMIT),
  };
}

/**
 * The newest good offer of all stores. One that is away, old or wrong never
 * hides a good one. Without any, the answer of the last store counts.
 */
export async function latestOffer(
  stores: readonly Store[],
  rule: Rule,
  signal: AbortSignal,
  now: () => number = Date.now
): Promise<Offer> {
  const answers = await Promise.allSettled(
    stores.map(async (store) =>
      readOffer(await store.offer(signal), rule, now())
    )
  );
  signal.throwIfAborted();
  let newest: Offer | undefined;
  let reason: unknown = new UpdateFailed('unknown');
  for (const answer of answers) {
    if (answer.status === 'rejected') reason = answer.reason;
    else if (!newest || answer.value.issued > newest.issued)
      newest = answer.value;
  }
  if (!newest) throw reason;
  return newest;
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
