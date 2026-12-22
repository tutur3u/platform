import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { openDatabase } from '../src/db/database';
import { Store } from '../src/db/store';
import { sampleGenerator } from '../src/generate/sample';
import { GenerationService } from '../src/generate/service';
import type { Generator } from '../src/generate/types';

let store: Store;

const fake = (generate: Generator['generate']): Generator => ({
  id: 'fake',
  label: 'Fake',
  defaultModel: 'm',
  ready: async () => true,
  generate,
});
const request = { collectionId: 'default-notes', provider: 'fake', instruction: 'x', count: 3 };

beforeEach(() => {
  store = new Store(openDatabase(':memory:'));
});
afterEach(() => store.db.close());

describe('generation', () => {
  test('the offline sample fills every default collection', async () => {
    const service = new GenerationService(store, [sampleGenerator]);
    for (const collection of store.listCollections()) {
      for (const locale of ['en', 'vi']) {
        const result = await service.run({
          collectionId: collection.id,
          provider: 'sample',
          instruction: 'anything',
          count: 5,
          locale,
        });
        expect(result.records).toHaveLength(5);
        expect(result.skipped).toBe(0);
      }
    }
  });

  test('keeps valid items, drops invalid ones and never exceeds the count', async () => {
    const service = new GenerationService(store, [
      fake(async () => [{ title: 'a' }, { nothing: true }, 'text', { title: 'b' }]),
    ]);
    const result = await service.run(request);
    expect(result.records.map((record) => record.data.title)).toEqual(['a']);
    expect(result.skipped).toBe(2);
  });

  test('stores only an error code when the generator throws', async () => {
    const service = new GenerationService(store, [
      fake(async () => {
        throw new Error('provider said: very private detail');
      }),
    ]);
    await expect(service.run(request)).rejects.toThrow('generation_failed');
    const rows = store.db.query('SELECT * FROM generations').all();
    expect(JSON.stringify(rows)).not.toContain('very private detail');
  });

  test('bounds the count and runs one generation at a time', async () => {
    let release = () => {};
    const service = new GenerationService(store, [
      fake(
        () =>
          new Promise((resolve) => {
            release = () => resolve([{ title: 'a' }]);
          })
      ),
    ]);
    for (const count of [0, 51, 1.5]) {
      await expect(service.run({ ...request, count })).rejects.toThrow('invalid_count');
    }
    const first = service.run(request);
    await expect(service.run(request)).rejects.toThrow('generation_busy');
    release();
    await first;
  });
});
