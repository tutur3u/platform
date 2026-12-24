import { expect, test } from 'bun:test';
import { replyCounts } from '../src/llm/reply-counts';

const part = (used: object, finishReason?: string) => ({ candidates: [{ finishReason }], usageMetadata: used });

test('each request of a reply that Google continues is counted, and what was written only when all of them ended', () => {
  const counts = replyCounts();
  counts.see(part({ promptTokenCount: 1_000 }));
  counts.see(part({ promptTokenCount: 1_000, candidatesTokenCount: 40, thoughtsTokenCount: 10 }, 'CONTINUATION'));
  counts.see(part({ promptTokenCount: 1_050, candidatesTokenCount: 30, cachedContentTokenCount: 900 }, 'CONTINUATION'));
  expect(counts.used(true)).toEqual({ inputTokens: 2_050, outputTokens: 80, cacheReadTokens: 900 });
  // A third one was cut off while it wrote.
  counts.see(part({ promptTokenCount: 1_100, candidatesTokenCount: 5 }));
  expect(counts.used(false)).toEqual({ inputTokens: 3_150, outputTokens: undefined, cacheReadTokens: 900 });
});

test('a reply of one request is counted as before, by its largest count', () => {
  const counts = replyCounts();
  expect(counts.used(true)).toEqual({ inputTokens: undefined, outputTokens: undefined, cacheReadTokens: undefined });
  counts.see({ type: 'message_start', message: { usage: { input_tokens: 10, cache_read_input_tokens: 90, output_tokens: 1 } } });
  counts.see({ type: 'message_delta', usage: { output_tokens: 7 } });
  expect(counts.used(false)).toMatchObject({ inputTokens: 100, outputTokens: undefined });
});
