import type {
  BlobStore,
  Clock,
  Identity,
  ModelRouter,
  Queue,
  VectorIndex,
} from '@tuturuuu/research-core';
import { describe, expect, test } from 'vitest';

const bytes = (text: string) => new TextEncoder().encode(text);

/** The `BlobStore` port contract: create-only puts, bounded reads, per-project keys. */
export function blobContract(name: string, setup: () => Promise<BlobStore>) {
  describe(`BlobStore contract: ${name}`, () => {
    test('round-trips bytes and keeps the first value on a repeated key', async () => {
      const blobs = await setup();
      await blobs.put('p1', 'files/a', bytes('first'), 'text/plain');
      await blobs.put('p1', 'files/a', bytes('second'), 'text/plain');
      expect(
        new TextDecoder().decode((await blobs.get('p1', 'files/a', 100))!)
      ).toBe('first');
    });

    test('reads a missing key as null and keeps projects apart', async () => {
      const blobs = await setup();
      await blobs.put('p1', 'files/a', bytes('one'), 'text/plain');
      expect(await blobs.get('p2', 'files/a', 100)).toBeNull();
      expect(await blobs.get('p1', 'files/missing', 100)).toBeNull();
    });

    test('refuses objects above the read limit and invalid limits', async () => {
      const blobs = await setup();
      await blobs.put('p1', 'files/big', bytes('0123456789'), 'text/plain');
      expect((await blobs.get('p1', 'files/big', 10))?.byteLength).toBe(10);
      await expect(blobs.get('p1', 'files/big', 9)).rejects.toThrow(RangeError);
      await expect(blobs.get('p1', 'files/big', 0)).rejects.toThrow(RangeError);
      await expect(blobs.get('p1', 'files/big', 1.5)).rejects.toThrow(
        RangeError
      );
    });
  });
}

export function unitVector(index: number, dimensions = 1024): number[] {
  const values = new Array<number>(dimensions).fill(0);
  values[index] = 1;
  return values;
}

/** The `VectorIndex` port contract: project-scoped cosine neighbours with bounded batches. */
export function vectorContract(
  name: string,
  setup: () => Promise<VectorIndex>
) {
  describe(`VectorIndex contract: ${name}`, () => {
    test('finds the nearest vectors of the same project only, best first', async () => {
      const index = await setup();
      const near = unitVector(0).map((value, i) => (i === 1 ? 0.2 : value));
      await index.upsert('p1', [
        { id: 'a', values: unitVector(0), documentId: 'd1' },
        { id: 'b', values: near, documentId: 'd2' },
        { id: 'c', values: unitVector(5), documentId: 'd3' },
      ]);
      await index.upsert('p2', [
        { id: 'z', values: unitVector(0), documentId: 'd9' },
      ]);
      const matches = await index.search('p1', unitVector(0), 2);
      expect(matches.map((m) => m.id)).toEqual(['a', 'b']);
      expect(matches[0]).toMatchObject({ documentId: 'd1' });
      expect(matches[0]!.score).toBeCloseTo(1, 5);
      expect(matches[0]!.score).toBeGreaterThan(matches[1]!.score);
    });

    test('replaces a vector with the same ID', async () => {
      const index = await setup();
      await index.upsert('p1', [
        { id: 'a', values: unitVector(0), documentId: 'd1' },
      ]);
      await index.upsert('p1', [
        { id: 'a', values: unitVector(3), documentId: 'd2' },
      ]);
      const [match] = await index.search('p1', unitVector(3), 1);
      expect(match).toMatchObject({ id: 'a', documentId: 'd2' });
    });

    test('refuses wrong dimensions, non-finite values, oversized batches and match counts', async () => {
      const index = await setup();
      await expect(
        index.upsert('p1', [{ id: 'a', values: [1, 2], documentId: 'd' }])
      ).rejects.toThrow();
      await expect(
        index.upsert('p1', [
          {
            id: 'a',
            values: unitVector(0).map((v, i) => (i ? v : Number.NaN)),
            documentId: 'd',
          },
        ])
      ).rejects.toThrow();
      await expect(
        index.upsert(
          'p1',
          Array.from({ length: 101 }, (_, i) => ({
            id: `v${i}`,
            values: unitVector(0),
            documentId: 'd',
          }))
        )
      ).rejects.toThrow(RangeError);
      await expect(index.search('p1', unitVector(0), 0)).rejects.toThrow(
        RangeError
      );
      await expect(index.search('p1', unitVector(0), 51)).rejects.toThrow(
        RangeError
      );
      await expect(index.upsert('p1', [])).resolves.toBeUndefined();
    });
  });
}

/** The `Queue` port contract: every sent pipeline message is delivered at least once. */
export function queueContract(
  name: string,
  setup: () => Promise<{
    queue: Queue<{ runId: string }>;
    delivered: () => Promise<string[]>;
  }>
) {
  describe(`Queue contract: ${name}`, () => {
    test('delivers each sent message', async () => {
      const { queue, delivered } = await setup();
      const a = 'a'.repeat(64);
      const b = 'b'.repeat(64);
      await queue.send({ runId: a });
      await queue.send({ runId: b });
      expect([...new Set(await delivered())].sort()).toEqual([a, b]);
    });
  });
}

/** The `ModelRouter` port contract for an allowed call and refused calls. */
export function routerContract(
  name: string,
  setup: () => {
    router: ModelRouter;
    allowed: Parameters<ModelRouter['embed']>[0];
    refused: Parameters<ModelRouter['embed']>[0][];
    requests: () => number;
  }
) {
  describe(`ModelRouter contract: ${name}`, () => {
    test('embeds through the allowed host and refuses everything else before any request', async () => {
      const { router, allowed, refused, requests } = setup();
      for (const call of refused)
        await expect(router.embed(call, 'text')).rejects.toThrow();
      expect(requests()).toBe(0);
      expect(await router.embed(allowed, 'text')).toEqual([0.5, 0.25]);
      expect(requests()).toBe(1);
    });
  });
}

export function clockIdentityContract(
  name: string,
  clock: Clock,
  identity: Identity
) {
  describe(`Clock and Identity contract: ${name}`, () => {
    test('the clock reads epoch milliseconds and identities do not repeat', () => {
      const now = clock.now();
      expect(Number.isSafeInteger(now)).toBe(true);
      expect(now).toBeGreaterThan(Date.UTC(2026, 0, 1));
      const ids = new Set(Array.from({ length: 200 }, () => identity.next()));
      expect(ids.size).toBe(200);
    });
  });
}
