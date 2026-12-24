import { expect, test } from 'bun:test';
import { timeAnswer, tokensPerSecond } from '../src/chat/speed';
import { noticeStart } from '../src/llm/stream-reply';

test('speed counts from the first token, thinking included, not from the first visible word', () => {
  let now = 100;
  const timer = timeAnswer(() => now);
  now = 1_100; timer.start();
  now = 2_100; timer.word('  '); timer.word('Yes');
  now = 3_100; timer.word('later'); timer.start();
  now = 5_100;
  const speed = timer.done({ inputTokens: 900, outputTokens: 200 });
  expect(speed).toEqual({ startMs: 1_000, wordMs: 2_000, totalMs: 5_000, inputTokens: 900, outputTokens: 200 });
  expect(tokensPerSecond(speed)).toEqual({ rate: 50, whole: false });
});

test('a reply in one piece is measured over the whole call, and unknown tokens give no speed', () => {
  expect(tokensPerSecond({ totalMs: 2_000, outputTokens: 100 })).toEqual({ rate: 50, whole: true });
  expect(tokensPerSecond({ startMs: 1_990, wordMs: 1_990, totalMs: 2_000, outputTokens: 100 })).toEqual({ rate: 50, whole: true });
  expect(tokensPerSecond({ totalMs: 2_000 })).toBeNull();
  expect(tokensPerSecond({ totalMs: 0, outputTokens: 5 })).toBeNull();
});

test('the start is noticed once, across split chunks, and the reply passes unchanged', async () => {
  const parts = ['data: {"choices":[{"delta":{"role":"assistant","content":""}}]}\n\n', 'data: {"choices":[{"delta":{"reasoning_con', 'tent":"Hm"}}]}\n\n', 'data: {"choices":[{"delta":{"content":"Chào"}}]}\n\n'];
  const seen: number[] = [];
  let sent = 0;
  const encoder = new TextEncoder();
  const source = new Response(new ReadableStream<Uint8Array>({
    pull(controller) {
      const part = parts[sent];
      if (part === undefined) return controller.close();
      sent += 1;
      controller.enqueue(encoder.encode(part));
    },
  }), { headers: { 'content-type': 'text/event-stream' } });
  const passed = noticeStart(source, () => seen.push(sent));
  expect(passed.headers.get('content-type')).toBe('text/event-stream');
  expect(await passed.text()).toBe(parts.join(''));
  expect(seen).toHaveLength(1);
  expect(seen[0]).toBeGreaterThanOrEqual(3);
});

test('words that only led to a lookup are not the first words of the answer', () => {
  let now = 0;
  const timer = timeAnswer(() => now);
  now = 1_000; timer.start(); timer.word('Let me look.');
  timer.again();
  now = 4_000; timer.word('Found.');
  now = 5_000;
  expect(timer.done({})).toMatchObject({ startMs: 1_000, wordMs: 4_000, totalMs: 5_000 });
});
