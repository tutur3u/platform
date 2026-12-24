import { afterEach, describe, expect, test } from 'bun:test';
import { LOCAL_PROVIDERS, localGenerator } from '../src/llm/local';
import { contextRoom, estimateTokens, roomForNotes } from '../src/local-ai/context-room';
import { LmStudio } from '../src/local-ai/lm-studio';
import { LmsCommand, parseEstimate } from '../src/local-ai/lms-command';
import { saveModelSettings } from '../src/local-ai/model-settings';
import type { Fetch } from '../src/net/pinned-fetch';
import { en } from '../src/ui/i18n/en';
import { vi } from '../src/ui/i18n/vi';
import { type Answer, chunk, fakeStudio, MODEL, openWith, sse } from './fake-lm-studio';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });
const open = (fetcher: Fetch) => openWith(fetcher, cleanup);
const lmstudio = LOCAL_PROVIDERS.find((provider) => provider.id === 'lmstudio')!;
const ollama = LOCAL_PROVIDERS.find((provider) => provider.id === 'ollama')!;

async function ask(fetcher: Fetch, provider = lmstudio, model = MODEL, signal = new AbortController().signal) {
  const run = await localGenerator(provider, open(fetcher).store, fetcher).prepareText!(model);
  return run({ system: 's', messages: [{ role: 'user', content: 'q' }], signal, onDelta: () => {}, answer: true });
}

describe('what went wrong with a local model', () => {
  const cases: [string, Answer, string][] = [
    ['a streamed overflow', () => sse('event: error\ndata: {"error":{"message":"request (27153 tokens) exceeds the available context size (8192 tokens), try increasing it"}}\n\n'), 'local_context_exceeded'],
    ['a refused overflow', () => Response.json({ error: { message: 'request (27153 tokens) exceeds the available context size', type: 'exceed_context_size_error' } }, { status: 400 }), 'local_context_exceeded'],
    ['a missing engine', () => Response.json({ error: { message: `Failed to load model "x". Error: No LM Runtime found for model format 'gguf'!` } }, { status: 400 }), 'local_engine_missing'],
    ['too little memory', () => Response.json({ error: { message: 'Failed to load model. Model loading was stopped due to insufficient system resources' } }, { status: 400 }), 'local_memory'],
    ['a model unloaded in the middle', () => sse(chunk({ content: 'Partly' }), 'event: error\ndata: {"error":{"message":"Model unloaded by user or API request."}}\n\n'), 'local_model_stopped'],
    ['a server that stopped in the middle', () => sse(chunk({ content: 'Partly' })), 'local_stopped'],
    ['an allowance spent on reasoning', () => sse(chunk({ role: 'assistant', content: '' }), chunk({}, 'length'), 'data: [DONE]\n\n'), 'local_output_limit'],
  ];
  for (const [name, answer, code] of cases) {
    test(`${name} is named, without the server's own words`, async () => {
      const error = await ask(fakeStudio({ loaded: 32_768, answer }).fetcher).catch((reason) => reason);
      expect(error).toMatchObject({ code });
      expect(error.detail).toBeUndefined();
      for (const messages of [en, vi]) expect(messages[`error.${code}` as keyof typeof en]).toBeTruthy();
    });
  }

  test('a model that is no longer installed is not quietly answered by another', async () => {
    const { fetcher, state } = fakeStudio({ loaded: 32_768 });
    await expect(ask(fetcher, lmstudio, 'some/other-model')).rejects.toMatchObject({ code: 'local_model_not_found' });
    expect(state.chats).toHaveLength(0);
  });
});

describe('loading a model for a question', () => {
  test('uses a context length that suits Lumen, and a shorter one when memory is short', async () => {
    const roomy = fakeStudio();
    await ask(roomy.fetcher);
    expect(roomy.state.loads).toEqual([{ model: MODEL, context_length: 32_768 }]);
    const tight = fakeStudio({ most: 16_384 });
    await ask(tight.fetcher);
    expect(tight.state.loads.map((load) => load.context_length)).toEqual([32_768, 16_384]);
    const loaded = fakeStudio({ loaded: 8_192 });
    await ask(loaded.fetcher);
    expect(loaded.state.loads).toEqual([]);
  });

  test('two questions at once load it once, and cancelling one does not stop the other', async () => {
    const { state, fetcher } = fakeStudio();
    const studio = new LmStudio(async (input, init) => { await Bun.sleep(5); return fetcher(input, init); });
    const first = new AbortController();
    const waiting = [first.signal, new AbortController().signal].map((signal) => studio.ready(lmstudio.defaultBaseURL, MODEL, {}, signal));
    setTimeout(() => first.abort(new Error('cancelled')), 8);
    const [cancelled, kept] = await Promise.allSettled(waiting);
    expect(cancelled!.status).toBe('rejected');
    expect(kept).toMatchObject({ status: 'fulfilled', value: { loaded: [{ context: 32_768 }] } });
    expect(state.loads).toHaveLength(1);
  });
});

test('what Lumen sends follows the context length', async () => {
  const sent: Record<string, number> = {};
  for (const [name, context, chosen] of [['small', 8_192, false], ['usual', 131_072, false], ['chosen', 131_072, true]] as const) {
    const { state, fetcher } = fakeStudio({ loaded: context });
    const app = open(fetcher);
    if (chosen) saveModelSettings(app.store, 'lmstudio', MODEL, { contextLength: context });
    const collection = app.store.createCollection({ name: 'Notes', fields: [{ key: 'body', label: 'Body', type: 'longtext' }] });
    app.store.createRecords(collection.id, Array.from({ length: 100 }, (_, n) => ({ body: `${n} ${'Cuộc họp dời sang thứ Năm tuần sau. '.repeat(35)}` })), 'import');
    await app.generation.ask({ provider: 'lmstudio', model: MODEL, question: 'When?', collectionId: collection.id });
    const prompt = state.chats[0]!.messages.map((message: { content: string }) => message.content).join('\n');
    sent[name] = prompt.length;
    expect(estimateTokens(prompt)).toBeLessThan(context * 0.75);
  }
  expect(sent.small).toBeGreaterThan(5_000);
  expect(sent.small).toBeLessThan(sent.usual! / 2);
  expect(sent.usual).toBeLessThanOrEqual(45_100);
  expect(sent.chosen).toBeGreaterThan(100_000);
});

test('a small window gets a passage of a long record, and one too small even for that says so', async () => {
  const ask = async (loaded: number) => {
    const { fetcher, state } = fakeStudio({ loaded });
    const app = open(fetcher);
    const collection = app.store.createCollection({ name: 'Notes', fields: [{ key: 'body', label: 'Body', type: 'longtext' }] });
    app.store.createRecords(collection.id, [{ body: 'long '.repeat(3_000) }], 'import');
    const answer = app.generation.ask({ provider: 'lmstudio', model: MODEL, question: 'When?', collectionId: collection.id });
    return { answer, state };
  };
  const small = await ask(4_096);
  await small.answer;
  const prompt = small.state.chats[0]!.messages.map((message: { content: string }) => message.content).join('\n');
  expect(prompt).toContain('long long');
  expect(estimateTokens(prompt)).toBeLessThan(4_096 * 0.75);
  const none = await ask(2_048);
  await expect(none.answer).rejects.toMatchObject({ code: 'local_context_exceeded' });
  expect(none.state.chats).toHaveLength(0);
});

test("Ollama's context length is read, loading the model when it is not running", async () => {
  let running = false;
  const calls: string[] = [];
  const fetcher: Fetch = async (input) => {
    const path = new URL(input instanceof Request ? input.url : input).pathname;
    calls.push(path);
    if (path === '/api/generate') { running = true; return Response.json({ done: true }); }
    if (path === '/api/tags') return Response.json({ models: [{ name: 'gemma4:latest', size: 9e9 }] });
    return Response.json({ models: running ? [{ name: 'gemma4:latest', context_length: 4_096, size: 14e9 }] : [] });
  };
  const room = await localGenerator(ollama, open(fetcher).store, fetcher).room!('gemma4', new AbortController().signal);
  // Its size is that of its file: what it takes in memory grows with the context length.
  expect(room).toMatchObject({ tokens: 4_096, reply: 1_024, bytes: 9e9 });
  expect(calls).toEqual(['/api/show', '/api/ps', '/api/generate', '/api/ps', '/api/tags']);
});

describe("LM Studio's command line", () => {
  test('gets each setting as its own argument, and only from a signed copy', async () => {
    const calls: string[][] = [];
    const command = new LmsCommand(() => '/lms', async () => true, async (args) => { calls.push(args); return { code: 0, text: '' }; });
    const { signal } = new AbortController();
    await command.load(MODEL, { contextLength: 65_536, gpu: 1, keepMinutes: 5 }, signal);
    await command.load(MODEL, { gpu: 0, keepMinutes: 0 }, signal);
    expect(calls).toEqual([
      ['/lms', 'load', MODEL, '--yes', '--context-length', '65536', '--gpu', 'max', '--ttl', '300'],
      ['/lms', 'load', MODEL, '--yes', '--gpu', 'off'],
    ]);
    await expect(command.load('--help', {}, signal)).rejects.toMatchObject({ code: 'local_model_name' });
    const unsigned = new LmsCommand(() => '/lms', async () => false, async () => { throw new Error('ran'); });
    await expect(unsigned.load(MODEL, {}, signal)).rejects.toMatchObject({ code: 'local_runtime_missing' });
    const short = new LmsCommand(() => '/lms', async () => true, async () => ({ code: 1, text: 'Model loading was stopped due to insufficient system resources' }));
    await expect(short.load(MODEL, {}, signal)).rejects.toMatchObject({ code: 'local_memory' });
  });

  test('its estimate is read as printed', () => {
    const text = 'Context Length: 32,768\nEstimated GPU Memory:   6.73 GiB\nEstimated Total Memory: 6.73 GiB\n\nEstimate: This model may be loaded based on your resource guardrails settings.';
    expect(parseEstimate(text)).toEqual({ bytes: Math.round(6.73 * 1024 ** 3), allowed: true });
    expect(parseEstimate('Model not found')).toBeUndefined();
  });
});

test('the reply keeps its share of the window', () => {
  expect(contextRoom(8_192, 40_000).reply).toBe(2_048);
  expect(contextRoom(131_072, 40_000).reply).toBe(8_192);
  expect(roomForNotes(contextRoom(8_192, 40_000), ['x'.repeat(3_800)])).toBe(8_192 - 2_048 - 256 - 1_008);
});
