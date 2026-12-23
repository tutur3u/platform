import { afterEach, describe, expect, setSystemTime, test } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { trackActivity } from '../src/chat/activity';
import { ChatStore } from '../src/chat/store';
import { observedChat } from '../src/chat/types';
import { openDatabase } from '../src/db/database';
import { Store } from '../src/db/store';
import { GenerationService } from '../src/generate/service';
import type { ExchangeRates } from '../src/insights/exchange-rates';
import { InsightsService } from '../src/insights/service';
import { keptOnce } from '../src/llm/prompt-cache';
import { Logger } from '../src/logs/logger';
import type { ModelCatalog } from '../src/model-catalog/service';
import type { CatalogModel } from '../src/model-catalog/types';
import { UsageStore } from '../src/usage/service';
import { PRICED } from './fixtures/answer-wire';

afterEach(() => { setSystemTime(); });

/** Usage with invented prices, or with none. */
function counting(models: CatalogModel[] = PRICED) {
  const store = new Store(openDatabase(':memory:'));
  return { store, usage: new UsageStore(store.db, { get: () => ({ updatedAt: 0, models }) } as unknown as ModelCatalog) };
}
const TOKENS = { inputTokens: 10_000, outputTokens: 100 };

test('without a list of prices a cost is unknown, never zero or a part of it', async () => {
  const { store, usage } = counting([]);
  for (const { provider, model } of PRICED) {
    for (const used of [TOKENS, { ...TOKENS, cacheReadTokens: 6_000 }, { ...TOKENS, cacheReadTokens: 10_000, cacheWriteTokens: 0 }, { inputTokens: 0, outputTokens: 0 }]) {
      expect(usage.record('ask', provider, model, used, 'thread').costUsd).toBeNull();
    }
  }
  expect(usage.record('ask', 'ollama', 'small', TOKENS).costUsd).toBe(0);
  const { total } = usage.overview();
  expect([total.costUsd, total.unpriced, total.requests, total.atLeast]).toEqual([0, 20, 21, null]);
  store.db.close();
});

test('a limit still counts a request whose cost is unknown, at the ordinary price', async () => {
  // No price for what is read again: 0.00001 a token in and 0.0001 out, twice that in above 50,000.
  const model = { ...PRICED[0]!, id: 'openai/gpt-oak', model: 'gpt-oak', input: '0.00001', output: '0.0001', cacheRead: undefined, cacheWrite: undefined,
    inputTiers: [{ cost: '0.00001', min: 0, max: 50_000 }, { cost: '0.00002', min: 50_000 }] };
  const { store, usage } = counting([model]);
  const logger = new Logger(':memory:');
  const service = new InsightsService(store, usage, logger);
  (service as unknown as { rates: Pick<ExchangeRates, 'quote'> }).rates = { quote: async () => null };
  const ask = (name: string, used: Parameters<UsageStore['record']>[3]) => usage.record('ask', 'openai', name, used).costUsd;
  setSystemTime(new Date(Date.UTC(2026, 11, 31, 12)));
  service.saveBudget(3, 'USD');
  // A model nobody has a price for, and an answer that was cut off, can't be counted by anyone.
  expect([ask('gpt-unlisted', { ...TOKENS, cacheReadTokens: 64 }), ask('gpt-oak', { inputTokens: 10_000 })]).toEqual([null, null]);
  expect(await service.budget()).toMatchObject({ spent: 0, uncounted: 0, unpriced: 2, alert: false });
  expect(ask('gpt-oak', { inputTokens: 100_000, outputTokens: 10_000, cacheReadTokens: 64 })).toBeNull();
  const seen = await service.budget();
  // Shown as unknown as before, but it reaches the limit.
  expect(seen).toMatchObject({ spent: 0, projection: 0, unpriced: 3, alert: true });
  expect(seen.uncounted).toBeCloseTo(3, 9);
  // The same request without a word about reading again has a cost, and is counted once.
  expect(ask('gpt-oak', { inputTokens: 100_000, outputTokens: 10_000 })).toBeCloseTo(3, 9);
  const both = await service.budget();
  expect([both.spent, both.uncounted].map((sum) => Math.round(sum * 1e6) / 1e6)).toEqual([3, 3]);
  // The next month starts at nothing.
  setSystemTime(new Date(Date.UTC(2027, 0, 1)));
  expect(await service.budget()).toMatchObject({ spent: 0, uncounted: 0, unpriced: 0, alert: false });
  logger.close();
  store.db.close();
});

describe('Gemini 4 from 12 January 2027 on', () => {
  const DAY = Date.UTC(2027, 0, 12);
  const at = (time: number, run: () => void) => { setSystemTime(new Date(time)); run(); };
  const lowOf = (db: Database, model: string, time: number) => {
    const list = PRICED.map((item) => ({ ...item, id: `google/${model}`, provider: 'google' as const, model }));
    let found: number | null | undefined;
    at(time, () => { found = new UsageStore(db, { get: () => ({ updatedAt: 0, models: list }) } as unknown as ModelCatalog).record('ask', 'google', model, TOKENS, 'thread').atLeast; });
    return Boolean(found);
  };

  test('a chat costs at least what is counted, and everything else stays exact', () => {
    const { store, usage } = counting();
    const cost = (operation: 'ask' | 'generate' | 'process', provider: string, model: string, thread?: string) => usage.record(operation, provider, model, TOKENS, thread).atLeast;
    at(DAY - 1, () => expect(cost('ask', 'google', 'gemini-4-neon', 'thread')).toBeUndefined());
    at(DAY, () => {
      expect(cost('ask', 'google', 'gemini-4-neon', 'thread')).toBe(1);
      expect(cost('generate', 'google', 'gemini-4-neon')).toBeUndefined();
      expect(cost('process', 'google', 'gemini-4-neon', 'thread')).toBeUndefined();
      expect(cost('ask', 'google', 'gemini-4-neon')).toBeUndefined();
      expect(cost('ask', 'google', 'gemini-3.8-flash', 'thread')).toBeUndefined();
      expect(cost('ask', 'openai', 'gpt-6-luna', 'thread')).toBeUndefined();
      // No price at all is still said as such.
      expect(usage.record('ask', 'google', 'gemini-4-unlisted', TOKENS, 'thread')).toMatchObject({ costUsd: null });
      const { total, models, days } = usage.overview();
      expect([total.atLeast, total.requests, total.unpriced]).toEqual([1, 8, 1]);
      expect(models.filter(({ atLeast }) => atLeast).map(({ name }) => name)).toEqual(['gemini-4-neon']);
      expect(days.reduce((sum, day) => sum + (day.atLeast ?? 0), 0)).toBe(1);
      expect(usage.thread('thread').atLeast).toBe(1);
      const { events } = usage.events({ start: 0, end: DAY, before: Number.MAX_SAFE_INTEGER });
      expect(events.map((event) => Object.hasOwn(event, 'atLeast'))).toEqual([false, false, false, false, false, false, true, false]);
    });
    store.db.close();
  });

  test('the same models are asked to keep nothing in a single request', () => {
    const { store } = counting();
    for (const model of ['gemini-4-neon', 'gemini-4-hydrogen', 'gemini-4-neon-fast', 'gemini-helium', 'gemini-5', 'gemini-10-tree', 'gemini-3.8-flash', 'gemini-2.5-pro', 'gemini-omni-1.2-flash']) {
      expect([model, lowOf(store.db, model, DAY)]).toEqual([model, Boolean(keptOnce('google', model).fields)]);
    }
    store.db.close();
  });

  test('the budget of the month knows', async () => {
    const { store, usage } = counting();
    const logger = new Logger(':memory:');
    const service = new InsightsService(store, usage, logger);
    (service as unknown as { rates: Pick<ExchangeRates, 'quote'> }).rates = { quote: async () => null };
    at(DAY - 1, () => usage.record('ask', 'google', 'gemini-4-neon', TOKENS, 'thread'));
    expect((await service.budget()).atLeast).toBe(0);
    at(DAY + 1, () => usage.record('ask', 'google', 'gemini-4-neon', TOKENS, 'thread'));
    expect((await service.budget()).atLeast).toBe(1);
    logger.close();
    store.db.close();
  });
});

test('an answer with a plan costs at least what is counted when only one of its two requests is known in full', async () => {
  const exact = { inputTokens: 10, outputTokens: 1, totalTokens: 11, costUsd: 0.5 };
  for (const [plan, answer, sum] of [[1, undefined, 1], [undefined, 1, 1], [1, 1, 2], [undefined, undefined, undefined]] as const) {
    const { store, usage: counted } = counting();
    store.createRecords('default-notes', [{ title: 'Willow' }], 'user');
    const charges = [plan, answer].map((atLeast) => ({ ...exact, ...(atLeast ? { atLeast } : {}) }));
    const service = new GenerationService(store, [{ id: 'google', label: 'Google', defaultModel: 'm', ready: async () => true, generate: async () => [],
      prepareText: async () => async (input) => { input.onUsage?.(TOKENS); return 'Willow [1].'; } }], {}, undefined, undefined, { record: () => charges.shift()! } as unknown as UsageStore);
    const chats = new ChatStore(store, counted);
    const detail = chats.detail(chats.create({ scope: { kind: 'all' } }).id);
    const { usage } = await service.ask({ provider: 'google', model: 'm', question: 'What is Willow?', threadId: detail.thread.id, observed: observedChat(detail), trace: trackActivity('research', () => {}) });
    expect(usage).toEqual({ ...exact, inputTokens: 20, outputTokens: 2, totalTokens: 22, costUsd: 1, ...(sum ? { atLeast: sum } : {}) });
    store.db.close();
  }
});
