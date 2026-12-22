// A cancelled request starts no paid work, and a provider that is already running
// sees the cancellation. Either way the generation slot is free again at once and
// nothing is stored, for generators with and without a prepare step.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { openDatabase } from '../src/db/database';
import { Store } from '../src/db/store';
import { LumenError } from '../src/errors';
import { GenerationService } from '../src/generate/service';
import type { GenerateInput, Generator } from '../src/generate/types';

let store: Store;
let collectionId: string;
beforeEach(() => {
  store = new Store(openDatabase(':memory:'));
  collectionId = store.createCollection({
    name: 'Cancel',
    fields: [{ key: 'title_1', label: 'Title', type: 'text' }],
  }).id;
});
afterEach(() => store.db.close());

const errorCode = (work: Promise<unknown>) =>
  work.then(
    () => 'resolved',
    (error) => (error instanceof LumenError ? error.code : String(error))
  );

const within = <T>(work: Promise<T>, ms: number) =>
  Promise.race([work, Bun.sleep(ms).then(() => Promise.reject(new Error(`no answer within ${ms} ms`)))]);

const logged = () =>
  store.db.query('SELECT provider, created, error FROM generations ORDER BY rowid').all() as {
    provider: string;
    created: number;
    error: string | null;
  }[];

const request = (provider: string) => ({ collectionId, provider, instruction: 'x', count: 1, locale: 'en' });

/**
 * A provider run that waits for its signal, or answers with one record after
 * `answerMs` when nothing cancels it. `seen` records what the run was handed.
 */
function providerRun(answerMs = 2_000) {
  const seen = { calls: 0, aborted: false };
  const run = async (input: GenerateInput) => {
    seen.calls += 1;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, answerMs);
      const stop = () => {
        clearTimeout(timer);
        seen.aborted = true;
        reject(input.signal.reason);
      };
      if (input.signal.aborted) stop();
      else input.signal.addEventListener('abort', stop, { once: true });
    });
    return [{ title_1: 'paid' }];
  };
  return { run, seen };
}

/** A generator that gets its key in `prepare`, and one that needs nothing before its run. */
function generators(onPrepare: () => void = () => {}) {
  const prepared = providerRun();
  const direct = providerRun();
  const withPrepare: Generator = {
    id: 'prepared',
    label: 'Prepared',
    defaultModel: 'm',
    ready: async () => true,
    prepare: async () => {
      onPrepare();
      return prepared.run;
    },
    generate: prepared.run,
  };
  const withoutPrepare: Generator = {
    id: 'direct',
    label: 'Direct',
    defaultModel: 'm',
    ready: async () => true,
    generate: direct.run,
  };
  const free: Generator = {
    id: 'free',
    label: 'Free',
    defaultModel: '',
    ready: async () => true,
    generate: async () => [{ title_1: 'free' }],
  };
  return { withPrepare, withoutPrepare, free, seen: { prepared: prepared.seen, direct: direct.seen } };
}

/** The slot is free: another run starts and stores its record. */
async function slotIsFree(service: GenerationService) {
  const result = await service.run(request('free'));
  expect(result.records.map((record) => record.data.title_1)).toEqual(['free']);
}

const paidRecords = () =>
  store.listRecords(collectionId).records.filter((record) => record.data.title_1 === 'paid');

describe('a request cancelled at the handoff to paid work', () => {
  test('a request cancelled while its key is got never starts the provider run', async () => {
    const cancel = new AbortController();
    const set = generators(() => cancel.abort());
    const service = new GenerationService(store, [set.withPrepare, set.free]);

    expect(await within(errorCode(service.run(request('prepared'), cancel.signal)), 3_000)).toBe('key_unavailable');
    expect(set.seen.prepared.calls).toBe(0);
    expect(paidRecords()).toEqual([]);
    expect(logged()).toEqual([{ provider: 'prepared', created: 0, error: 'key_unavailable' }]);
    await slotIsFree(service);
  });

  test('a request already cancelled never starts the run of a generator without a prepare step', async () => {
    const set = generators();
    const service = new GenerationService(store, [set.withoutPrepare, set.free]);

    expect(await within(errorCode(service.run(request('direct'), AbortSignal.abort())), 3_000)).toBe(
      'key_unavailable'
    );
    expect(set.seen.direct.calls).toBe(0);
    expect(paidRecords()).toEqual([]);
    expect(logged()).toEqual([{ provider: 'direct', created: 0, error: 'key_unavailable' }]);
    await slotIsFree(service);
  });
});

describe('a request cancelled while the provider runs', () => {
  for (const kind of ['prepared', 'direct'] as const) {
    test(`the ${kind} provider run sees the cancellation, the slot is freed and nothing is stored`, async () => {
      const set = generators();
      const service = new GenerationService(store, [set.withPrepare, set.withoutPrepare, set.free]);
      const cancel = new AbortController();
      const running = errorCode(service.run(request(kind), cancel.signal));
      while (set.seen[kind].calls === 0) await Bun.sleep(5);

      // The run holds the slot while the provider works.
      expect(await errorCode(service.run(request('free')))).toBe('generation_busy');
      cancel.abort();

      expect(await within(running, 3_000)).toBe('generation_failed');
      expect(set.seen[kind].aborted).toBe(true);
      expect(paidRecords()).toEqual([]);
      expect(logged().filter((row) => row.provider === kind)).toEqual([
        { provider: kind, created: 0, error: 'generation_failed' },
      ]);
      await slotIsFree(service);
    });
  }
});
