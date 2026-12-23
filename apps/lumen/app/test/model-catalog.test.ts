import { afterEach, expect, test } from 'bun:test';
import { openDatabase } from '../src/db/database';
import { ModelCatalog } from '../src/model-catalog/service';
import { CATALOG_URL } from '../src/model-catalog/types';
import { UsageStore } from '../src/usage/service';
import { temporaryHome } from './helpers';

/** An invented list in the form the address answers with. */
const LIST = { data: [
  { id: 'openai/paper-boat-2', name: 'Paper Boat 2', type: 'language', context_window: 64_000, tags: ['structured-output'], pricing: { input: '0.000002', output: '0.000006', input_cache_read: '0.0000002' } },
  { id: 'anthropic/tin-kite-1.5', name: 'Tin Kite 1.5', type: 'language', context_window: 32_000, pricing: { input: '0.000001' } },
  { id: 'elsewhere/not-offered', name: 'Not offered', type: 'language', context_window: 1 },
] };
let cleanup = () => {};
afterEach(() => cleanup());

function start(answer: () => Response | Promise<Response>) {
  const temp = temporaryHome();
  cleanup = temp.cleanup;
  const asked: string[] = [];
  const fetcher = (async (input: string) => { asked.push(input); return answer(); }) as unknown as typeof fetch;
  return { asked, open: () => new ModelCatalog(temp.home, fetcher) };
}

test('no model and no price comes with Lumen: the first list is fetched, waited for and kept', async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const { asked, open } = start(async () => { await gate; return Response.json(LIST); });
  const catalog = open();
  expect(catalog.get()).toEqual({ updatedAt: 0, models: [] });
  const both = Promise.all([catalog.list(), catalog.list()]);
  await Bun.sleep(5);
  release();
  for (const { models } of await both) expect(models.map(({ provider, model }) => [provider, model])).toEqual([['openai', 'paper-boat-2'], ['anthropic', 'tin-kite-1-5']]);
  expect(asked).toEqual([CATALOG_URL]);
  // The next start has it without asking.
  expect((await open().list()).models).toHaveLength(2);
  expect(asked).toHaveLength(1);
});

test('without a connection the list stays empty, answers, and is not asked for again at once', async () => {
  const { asked, open } = start(() => { throw new Error('offline'); });
  const catalog = open();
  for (let times = 0; times < 3; times += 1) expect(await catalog.list()).toEqual({ updatedAt: 0, models: [] });
  expect(asked).toHaveLength(1);
  // Asking by hand always tries, and says that it failed.
  await expect(catalog.refresh()).rejects.toMatchObject({ code: 'catalog_refresh_failed' });
  expect(asked).toHaveLength(2);
});

test('a cost is unknown until the price is, and never zero', async () => {
  const { open } = start(() => Response.json(LIST));
  const catalog = open(), db = openDatabase(':memory:'), usage = new UsageStore(db, catalog);
  const ask = (provider: string, model: string) => usage.record('ask', provider, model, { inputTokens: 1_000, outputTokens: 500 }).costUsd;
  expect(ask('openai', 'paper-boat-2')).toBeNull();
  await catalog.list();
  expect(ask('openai', 'paper-boat-2')).toBeCloseTo(0.005, 9);
  // A model with half a price, and one that is not listed.
  expect(ask('anthropic', 'tin-kite-1-5')).toBeNull();
  expect(ask('openai', 'typed-by-hand')).toBeNull();
  expect(db.query('SELECT count(*) AS requests, count(cost_nanos) AS priced FROM ai_usage').get()).toEqual({ requests: 4, priced: 1 });
  db.close();
});
