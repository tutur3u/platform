import { expect, test } from 'bun:test';
import { openDatabase } from '../src/db/database';
import { Store } from '../src/db/store';
import { tokenCounter } from '../src/generate/ai-logging';
import { replyCounts } from '../src/llm/reply-counts';
import type { ModelCatalog } from '../src/model-catalog/service';
import { UsageStore } from '../src/usage/service';

const part = (used: object, finishReason?: string) => ({ candidates: [{ finishReason }], usageMetadata: used });

test('each request of a reply that Google continues is counted, and what was written only when all of them ended', () => {
  const counts = replyCounts();
  counts.see(part({ promptTokenCount: 1_000 }));
  counts.see(part({ promptTokenCount: 1_000, candidatesTokenCount: 40, thoughtsTokenCount: 10 }, 'CONTINUATION'));
  counts.see(part({ promptTokenCount: 1_050, candidatesTokenCount: 30, cachedContentTokenCount: 900 }, 'CONTINUATION'));
  expect(counts.used(true)).toMatchObject({ inputTokens: 2_050, outputTokens: 80, cacheReadTokens: 900, requests: [{ inputTokens: 1_000, outputTokens: 50 }, { inputTokens: 1_050, outputTokens: 30, cacheReadTokens: 900 }] });
  // A third one was cut off while it wrote.
  counts.see(part({ promptTokenCount: 1_100, candidatesTokenCount: 5 }));
  expect(counts.used(false)).toMatchObject({ inputTokens: 3_150, outputTokens: undefined, cacheReadTokens: 900 });
});

test('a reply of one request is counted as before, by its largest count', () => {
  const counts = replyCounts();
  expect(counts.used(true)).toEqual({ inputTokens: undefined, outputTokens: undefined, cacheReadTokens: undefined });
  counts.see({ type: 'message_start', message: { usage: { input_tokens: 10, cache_read_input_tokens: 90, output_tokens: 1 } } });
  counts.see({ type: 'message_delta', usage: { output_tokens: 7 } });
  expect(counts.used(false)).toMatchObject({ inputTokens: 100, outputTokens: undefined });
});

test('counts that come behind the end of a request are still about that one', () => {
  const counts = replyCounts();
  for (let at = 0; at < 2; at += 1) {
    counts.see(part({ promptTokenCount: 100, candidatesTokenCount: 7 }, 'CONTINUATION'));
    counts.see({ usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 9 } });
  }
  expect(counts.used(true)).toMatchObject({ inputTokens: 200, outputTokens: 18 });
  // The next one begins with something of its reply.
  counts.see(part({ promptTokenCount: 100 }));
  expect(counts.used(false)).toMatchObject({ inputTokens: 300, outputTokens: undefined });
});

test('several requests cost what each of them costs by its own size', () => {
  const store = new Store(openDatabase(':memory:'));
  const steps = (low: string, high: string) => [{ min: 0, max: 200_000, cost: low }, { min: 200_000, cost: high }];
  const model = { id: 'google/tree', provider: 'google', model: 'tree', name: 'Tree', context: 1_000_000, capabilities: [], input: '0.000001', output: '0.00001', cacheRead: '0.0000001',
    inputTiers: steps('0.000001', '0.000002'), outputTiers: steps('0.00001', '0.00002'), cacheReadTiers: steps('0.0000001', '0.0000002') };
  const usage = new UsageStore(store.db, { get: () => ({ updatedAt: 0, models: [model] }) } as unknown as ModelCatalog);
  const cost = (...reports: Parameters<ReturnType<typeof tokenCounter>['onUsage']>[0][]) => {
    const counter = tokenCounter();
    for (const report of reports) counter.onUsage(report);
    return usage.record('ask', 'google', 'tree', counter.usage).costUsd;
  };
  const small = { inputTokens: 150_000, outputTokens: 1_000 };
  expect(cost(small)).toBeCloseTo(0.16, 9);
  expect(cost(small, small)).toBeCloseTo(0.32, 9);
  // One that is over the step by itself costs more, and the other does not.
  expect(cost(small, { inputTokens: 250_000, outputTokens: 1_000 })).toBeCloseTo(0.16 + 0.52, 9);
  expect(cost(small, { ...small, inputTokenDetails: { cacheReadTokens: 100_000 } })).toBeCloseTo(0.16 + 0.07, 9);
  const counts = replyCounts();
  for (let at = 0; at < 5; at += 1) counts.see(part({ promptTokenCount: 150_000, candidatesTokenCount: 1_000 }, 'CONTINUATION'));
  expect(cost(counts.used(true))).toBeCloseTo(0.8, 9);
  // Without a count of one of them the sum is priced as before, and an answer that was cut off has no price.
  expect(cost(small, { inputTokens: 150_000 })).toBeCloseTo(300_000 * 0.000002 + 1_000 * 0.00002, 9);
  expect(cost(counts.used(false), { inputTokens: 5 })).toBeNull();
  store.db.close();
});
