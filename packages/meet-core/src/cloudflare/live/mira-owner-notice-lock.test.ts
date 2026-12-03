import type {
  DurableObjectNamespace,
  DurableObjectStorage,
} from '@cloudflare/workers-types';
import { describe, expect, it } from 'vitest';
import {
  acquireMiraOwnerNoticeLock,
  releaseMiraOwnerNoticeLock,
  routeMiraOwnerNotice,
  withDurableMiraOwnerNoticeLock,
} from './mira-owner-notice-lock';

const LOCK_MS = 15_000;

function memoryStorage() {
  const map = new Map<string, unknown>();
  let chain = Promise.resolve();
  const storage = {
    transaction<T>(
      run: (txn: {
        get: <V>(key: string) => Promise<V | undefined>;
        put: <V>(key: string, value: V) => Promise<void>;
        delete: (key: string) => Promise<boolean>;
      }) => Promise<T>
    ) {
      const next = chain.then(() =>
        run({
          get: async <V>(key: string) => map.get(key) as V | undefined,
          put: async (key, value) => {
            map.set(key, value);
          },
          delete: async (key) => map.delete(key),
        })
      );
      chain = next.then(
        () => undefined,
        () => undefined
      );
      return next;
    },
  };
  return storage as unknown as DurableObjectStorage;
}

function namespaceFor(storage: DurableObjectStorage) {
  return {
    idFromName: (name: string) => name,
    get: () => ({
      fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
        const response = await routeMiraOwnerNotice(
          storage,
          new Request(input, init)
        );
        return response ?? new Response(null, { status: 404 });
      },
    }),
  } as unknown as DurableObjectNamespace;
}

describe('Mira owner notice lock', () => {
  it('lets one holder through and releases only that token', async () => {
    const storage = memoryStorage();
    const first = await Promise.all(
      ['a'.repeat(8), 'b'.repeat(8), 'c'.repeat(8)].map((token) =>
        acquireMiraOwnerNoticeLock(storage, token, 1_000)
      )
    );
    expect(first.filter(Boolean)).toHaveLength(1);
    await releaseMiraOwnerNoticeLock(storage, 'nope-nope');
    expect(
      await acquireMiraOwnerNoticeLock(storage, 'd'.repeat(8), 1_000)
    ).toBe(false);
    await releaseMiraOwnerNoticeLock(storage, 'a'.repeat(8));
    expect(
      await acquireMiraOwnerNoticeLock(storage, 'e'.repeat(8), 1_000)
    ).toBe(true);
  });

  it('replaces a holder whose lease has expired', async () => {
    const storage = memoryStorage();
    expect(await acquireMiraOwnerNoticeLock(storage, 'a'.repeat(8), 0)).toBe(
      true
    );
    expect(
      await acquireMiraOwnerNoticeLock(storage, 'b'.repeat(8), LOCK_MS + 1)
    ).toBe(true);
  });

  it('runs the critical section one caller at a time', async () => {
    const namespace = namespaceFor(memoryStorage());
    let active = 0;
    let peak = 0;
    await Promise.all(
      Array.from({ length: 6 }, () =>
        withDurableMiraOwnerNoticeLock(namespace, 'ws-1', async () => {
          active += 1;
          peak = Math.max(peak, active);
          await new Promise((resolve) => setTimeout(resolve, 15));
          active -= 1;
        })
      )
    );
    expect(peak).toBe(1);
  });
});
