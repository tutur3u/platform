import { afterEach, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import { RecordExtractor } from '../src/generate/record-extractor';
import type { Fetch } from '../src/net/pinned-fetch';
import { dispatch } from '../src/server/router';
import { chatDelta, chatEnd, chatSse } from './fixtures/chat-sse';
import { canaryKey, memoryKeychain, temporaryHome, withoutOllamaChat } from './helpers';

const cleanup: (() => void)[] = [];
afterEach(() => {
  while (cleanup.length) cleanup.pop()?.();
});

const collectionId = 'default-notes';
const key = canaryKey(['stream-', 'canary-']);
const author = { title: 'One', body: 'First note', tags: 'a' };

function open(fetcher: Fetch) {
  const temporary = temporaryHome();
  const app = openApp(temporary.home, { keychain: memoryKeychain(), fetch: fetcher, localFetch: withoutOllamaChat(fetcher), logsPath: ':memory:' });
  cleanup.push(temporary.cleanup, app.close);
  const stream = async (provider: string, body?: Record<string, unknown>, signal?: AbortSignal) =>
    dispatch(app.routes, new Request(`http://lumen.test/api/collections/${collectionId}/generate/stream`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, signal,
      body: JSON.stringify({ provider, model: 'mock', instruction: 'Private instruction', count: 3, ...body }),
    })) as Promise<Response>;
  return { app, stream };
}

function lines(text: string): unknown[] {
  return text.trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

function completion(content: string) {
  return Response.json({
    id: 'chat', object: 'chat.completion', created: 1, model: 'model',
    choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
  });
}

test('extracts complete records through split escapes, nested brackets, invalid values, and partial tails', () => {
  const values: unknown[] = [];
  const extractor = new RecordExtractor();
  const text = 'Here is the JSON:\n```json\n' + JSON.stringify({
    records: [{ text: 'a } ] \\ \\"quote', nested: [{ field: '[' }] }, 3, { second: 'yes' }],
  });
  const add = (value: unknown) => values.push(value);
  for (const char of text.slice(0, -3)) extractor.push(char, add);
  expect(values).toEqual([{ text: 'a } ] \\ \\"quote', nested: [{ field: '[' }] }, 3]);
  for (const char of text.slice(-3)) extractor.push(char, add);
  expect(values.at(-1)).toEqual({ second: 'yes' });
  extractor.push(' trailing text {"records": [{"fake": true}]}', add);
  expect(values).toHaveLength(3);
});

for (const provider of ['tuturuuu-ai', 'ollama']) {
  test(`${provider} emits a validated record while the provider still has data to send`, async () => {
    const encoder = new TextEncoder();
    const wire = Promise.withResolvers<ReadableStreamDefaultController<Uint8Array>>();
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    const { app, stream } = open(async (input, init) => {
      calls.push({ url: String(input), body: JSON.parse(String(init?.body)) });
      return new Response(new ReadableStream<Uint8Array>({ start: wire.resolve }), {
        headers: { 'content-type': 'text/event-stream' },
      });
    });
    if (provider === 'tuturuuu-ai') await app.secrets.set(provider, key);
    app.store.setSetting('logs.verbose', 'true');
    const response = await stream(provider, { preview: false });
    expect(response.headers.get('content-type')).toBe('application/x-ndjson');
    const reader = response.body!.getReader();
    const read = async () => new TextDecoder().decode((await reader.read()).value);
    expect(lines(await read())).toEqual([{ type: 'started', total: 3 }]);
    const controller = await wire.promise;
    controller.enqueue(encoder.encode(chatDelta('{"records":[' + JSON.stringify(author), 'assistant')));
    expect(lines(await read())).toEqual([{ type: 'record', index: 0, data: author }]);
    expect(app.store.listRecords(collectionId).total).toBe(0);
    await expect(app.generation.run({ collectionId, provider: 'sample', instruction: 'Wait', count: 1 }))
      .rejects.toMatchObject({ status: 409, code: 'generation_busy' });
    await expect(stream(provider)).rejects.toMatchObject({ status: 409, code: 'generation_busy' });
    controller.enqueue(encoder.encode(chatDelta(',{"title":""},{"title":"Three"},{"title":"Too many"}]}') + chatEnd()));
    controller.close();
    expect(lines(await read() + await read() + await read())).toEqual([
      { type: 'skipped', index: 1 },
      { type: 'record', index: 2, data: { title: 'Three', body: null, tags: null } },
      { type: 'done', received: 2, skipped: 1 },
    ]);
    expect(await reader.read()).toMatchObject({ done: true });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.body).toMatchObject({ stream: true });
    expect(calls[0]?.url).toBe(provider === 'ollama' ? 'http://localhost:11434/v1/chat/completions' : 'https://ai.tuturuuu.com/v1/chat/completions');
    expect(app.store.listRecords(collectionId).total).toBe(0);
    const entry = app.logger.list({ source: 'ai', limit: 1 }).entries[0];
    expect(entry).toMatchObject({ event: 'generate', data: { recordCount: 3, provider, usage: { totalTokens: 7 } } });
    expect(entry?.data?.prompt).toBeUndefined();
  }, 3_000);
}

test.each(['openai', 'anthropic', 'google'] as const)('%s streams its native structured response', async (provider) => {
  const first = '{"records":[' + JSON.stringify(author);
  const last = ']}';
  const message = { type: 'message', id: 'message-1' };
  const events = {
    openai: [
      { type: 'response.created', response: { id: 'response-1', created_at: 1, model: 'gpt-6-luna' } },
      { type: 'response.output_item.added', output_index: 0, item: message },
      { type: 'response.output_text.delta', item_id: message.id, output_index: 0, delta: first },
      { type: 'response.output_text.delta', item_id: message.id, output_index: 0, delta: last },
      { type: 'response.output_item.done', output_index: 0, item: message },
      { type: 'response.completed', response: {} },
    ],
    anthropic: [
      { type: 'message_start', message: { id: 'message-1', model: 'claude-haiku-5-5', role: 'assistant', usage: { input_tokens: 1 } } },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: first } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: last } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1 } },
      { type: 'message_stop' },
    ],
    google: [
      { candidates: [{ content: { role: 'model', parts: [{ text: first }] } }] },
      { candidates: [{ content: { role: 'model', parts: [{ text: last }] }, finishReason: 'STOP' }] },
    ],
  };
  const endpoint = {
    openai: 'https://api.openai.com/v1/responses',
    anthropic: 'https://api.anthropic.com/v1/messages',
    google: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:streamGenerateContent?alt=sse',
  };
  const calls: string[] = [];
  const { app, stream } = open(async (url) => {
    calls.push(String(url));
    return new Response(events[provider].map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''), {
      headers: { 'content-type': 'text/event-stream' },
    });
  });
  await app.secrets.set(provider, key);
  const response = await stream(provider, { model: undefined });
  expect(lines(await response.text())).toEqual([
    { type: 'started', total: 3 },
    { type: 'record', index: 0, data: author },
    { type: 'done', received: 1, skipped: 0 },
  ]);
  expect(calls).toEqual([endpoint[provider]]);
});

test('cloud may reuse an ordinary completion response without a second paid call', async () => {
  let calls = 0;
  const { app, stream } = open(async () => {
    calls += 1;
    return completion(JSON.stringify({ records: [author] }));
  });
  await app.secrets.set('tuturuuu-ai', key);
  const response = await stream('tuturuuu-ai');
  expect(lines(await response.text())).toEqual([
    { type: 'started', total: 3 },
    { type: 'record', index: 0, data: author },
    { type: 'done', received: 1, skipped: 0 },
  ]);
  expect(calls).toBe(1);
});

test('local can consume a non-streaming completion without calling the provider again', async () => {
  let calls = 0;
  const { stream } = open(async () => {
    calls += 1;
    return completion(JSON.stringify({ records: [author] }));
  });
  expect(lines(await (await stream('ollama')).text())).toContainEqual({ type: 'record', index: 0, data: author });
  expect(calls).toBe(1);
});

test('local retries a refused streaming request with the structured fallback chain', async () => {
  const requests: Record<string, unknown>[] = [];
  const { stream } = open(async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    requests.push(body);
    return body.stream
      ? new Response('streaming is unsupported', { status: 501 })
      : completion(JSON.stringify({ records: [author] }));
  });
  expect(lines(await (await stream('ollama')).text())).toContainEqual({ type: 'record', index: 0, data: author });
  expect(requests).toHaveLength(2);
  expect(requests[1]?.response_format).toBeDefined();
});

test('cloud can validate a bare array from the same reply when incremental extraction emits nothing', async () => {
  let calls = 0;
  const { app, stream } = open(async () => {
    calls += 1;
    return chatSse([JSON.stringify([author])]);
  });
  await app.secrets.set('tuturuuu-ai', key);
  expect(lines(await (await stream('tuturuuu-ai')).text())).toContainEqual({ type: 'record', index: 0, data: author });
  expect(calls).toBe(1);
});

test('cloud refuses an echoed key before emitting its record and does not retry', async () => {
  let calls = 0;
  const { app, stream } = open(async () => {
    calls += 1;
    const raw = JSON.stringify({ records: [{ ...author, extra: key }] });
    return chatSse([raw.slice(0, -10), raw.slice(-10)]);
  });
  await app.secrets.set('tuturuuu-ai', key);
  const text = await (await stream('tuturuuu-ai')).text();
  expect(lines(text)).toEqual([{ type: 'started', total: 3 }, { type: 'error', code: 'provider_key_echoed' }]);
  expect(text).not.toContain(key);
  expect(JSON.stringify(app.logger.list())).not.toContain(key);
  expect(calls).toBe(1);
});

test('local streaming occupies the plain JSON stage and repairs a bad reply once', async () => {
  const requests: Record<string, unknown>[] = [];
  const { stream } = open(async (_url, init) => {
    requests.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    return requests.length === 1 ? chatSse(['{"records":[{"title":""}]}']) : chatSse([JSON.stringify({ records: [author] })]);
  });
  expect(lines(await (await stream('ollama')).text())).toEqual([
    { type: 'started', total: 3 },
    { type: 'record', index: 0, data: author },
    { type: 'done', received: 1, skipped: 0 },
  ]);
  expect(requests).toHaveLength(2);
  expect(requests[0]?.response_format).toBeUndefined();
  expect(JSON.stringify(requests[1]?.messages)).toContain('The JSON did not match the format');
});

test('a server rejecting streaming can complete through the original provider chain', async () => {
  const requests: Record<string, unknown>[] = [];
  const { app, stream } = open(async (_url, init) => {
    requests.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    if (requests.length === 1) return new Response('provider private failure', { status: 501 });
    return completion(JSON.stringify({ records: [author] }));
  });
  await app.secrets.set('tuturuuu-ai', key);
  expect(lines(await (await stream('tuturuuu-ai')).text())).toContainEqual({ type: 'record', index: 0, data: author });
  expect(requests).toHaveLength(2);
  expect(requests[0]?.stream).toBe(true);
  expect(requests[1]?.stream).not.toBe(true);
  expect(JSON.stringify(app.logger.list())).not.toContain('provider private failure');
});

test('a cloud error or an empty reply ends with a safe code and no retry', async () => {
  const send = [new Response('private provider text', { status: 401 }), chatSse(['{"records":[]}'])];
  const { app, stream } = open(async () => send.shift() ?? new Response(null, { status: 500 }));
  await app.secrets.set('tuturuuu-ai', key);
  expect(lines(await (await stream('tuturuuu-ai')).text())).toEqual([
    { type: 'started', total: 3 }, { type: 'error', code: 'provider_auth' },
  ]);
  expect(lines(await (await stream('tuturuuu-ai')).text())).toEqual([
    { type: 'started', total: 3 }, { type: 'error', code: 'generation_empty' },
  ]);
  expect(send).toHaveLength(0);
  expect(JSON.stringify(app.logger.list())).not.toContain('private provider text');
});

test('cancellation aborts the provider and frees the shared slot', async () => {
  const call = Promise.withResolvers<AbortSignal>();
  const aborted = Promise.withResolvers<void>();
  const { app, stream } = open(async (_url, init) => {
    const signal = init!.signal!;
    call.resolve(signal);
    return new Promise((_, reject) => signal.addEventListener('abort', () => {
      aborted.resolve();
      reject(signal.reason);
    }, { once: true }));
  });
  await app.secrets.set('tuturuuu-ai', key);
  const response = await stream('tuturuuu-ai');
  const signal = await call.promise;
  await response.body!.cancel();
  await aborted.promise;
  expect(signal.aborted).toBe(true);
  for (let attempt = 0; attempt < 20; attempt += 1) {
    if (app.logger.list({ source: 'generation' }).entries.length) break;
    await Bun.sleep(5);
  }
  expect(await app.generation.run({ collectionId, provider: 'sample', count: 1, instruction: 'After' }))
    .toMatchObject({ skipped: 0 });
});

test('offline sample streams via the existing generator and applies the same limits', async () => {
  const { app, stream } = open(async () => { throw new Error('unexpected fetch'); });
  await expect(stream('sample', { count: 51 })).rejects.toMatchObject({ code: 'invalid_count' });
  await expect(stream('sample', { instruction: ' ' })).rejects.toMatchObject({ code: 'invalid_instruction' });
  const response = await stream('sample', { count: 2 });
  const events = lines(await response.text());
  expect(events).toHaveLength(4);
  expect(events.at(-1)).toEqual({ type: 'done', received: 2, skipped: 0 });
  expect(app.store.listRecords(collectionId).total).toBe(0);
});
