// @vitest-environment node
import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  extractLabanDetails,
  fetchLaban,
  normalizeLabanSuggestions,
} from './laban';

async function readChunks(chunks: Uint8Array[], cancel?: () => void) {
  const original = globalThis.fetch;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      if (!cancel) controller.close();
    },
    cancel,
  });
  globalThis.fetch = async () => new Response(stream);
  try {
    const response = await fetchLaban(
      new URL('https://dict.laban.vn/find'),
      new AbortController().signal
    );
    return await response.text();
  } finally {
    globalThis.fetch = original;
  }
}

test('counts streamed bytes without a length header and cancels overflow', async () => {
  const limit = new Uint8Array(512 * 1024);
  assert.equal((await readChunks([limit])).length, limit.length);
  let cancelled = false;
  await assert.rejects(
    readChunks([limit, new Uint8Array(1)], () => {
      cancelled = true;
    }),
    /Dictionary response too large/
  );
  assert.equal(cancelled, true);
});

test('preserves Vietnamese text split across stream chunks', async () => {
  const bytes = new TextEncoder().encode('ăn');
  assert.equal(await readChunks([bytes.slice(0, 1), bytes.slice(1)]), 'ăn');
});

test('bounds dictionary size and markup before extracting definitions', () => {
  assert.throws(
    () => extractLabanDetails('ă'.repeat(262145), 'eat'),
    /HTML too large/
  );
  assert.throws(
    () => extractLabanDetails('<b>'.repeat(2049), 'eat'),
    /Too much dictionary markup/
  );
  assert.throws(
    () => extractLabanDetails('\0'.repeat(180000), 'eat'),
    /HTML too large/
  );
  const result = extractLabanDetails(
    '<div class="word_tab_title_0"><h2>eat <span>(v)</span></h2></div><div class="slide_content" rel="0"><div class="content"><div class="green bold margin25">ăn</div></div></div>',
    'fallback'
  );
  assert.equal(result.word, 'eat');
  assert.equal(result.definition, 'ăn');
});

test('bounds previews separately and preserves valid Unicode and neighboring items', () => {
  const items = normalizeLabanSuggestions({
    suggestions: [
      { data: '\0'.repeat(180000), select: 'too large after cleaning' },
      { data: '<i>'.repeat(2049), select: 'ignored' },
      { data: '<span class="fl">eat</span><p>ăn 🍎\u0000\uDC00</p>' },
    ],
  });
  assert.deepEqual(
    items.map(({ word, definition }) => [word, definition]),
    [['eat', 'ăn 🍎��']]
  );
  assert.equal(
    normalizeLabanSuggestions({
      suggestions: Array(51).fill({ select: 'eat' }),
    }).length,
    50
  );
});
