import { afterAll, afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Question } from '../tools/benchmark/ask';
import { Ledger } from '../tools/benchmark/ledger';
import { askPaid, plainRequest, readKey } from '../tools/benchmark/paid';
import { highestCost, NANO, PAID_MODELS, type PaidProvider, priceOf } from '../tools/benchmark/prices';
import { canaryKey, temporaryHome } from './helpers';

const NOW = Date.parse('2026-12-23T03:00:00Z');
const { home, cleanup } = temporaryHome();
afterAll(cleanup);
/** Invented keys that begin as each service's own do. */
const KEYS: Record<PaidProvider, string> = { openai: canaryKey(['sk-', 'proj-']), anthropic: canaryKey(['sk-ant-', 'api03-']), google: canaryKey(['A', 'Q.']) };
const key = KEYS.openai;
const [OPENAI] = PAID_MODELS;
const question: Question = { system: 'Answer briefly.', prompt: 'Who orders the shelves?', maxOutputTokens: 200 };
let count = 0, ledger: Ledger;
beforeEach(() => { ledger = Ledger.create({ limit: NANO, earlier: 0, folder: join(home, `paid-${count += 1}`) }); });
afterEach(() => ledger.close());

const sse = (events: unknown[]) => new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } });
/** What each service sends for one short answer that took 300 tokens in and 12 out. */
const REPLIES: Record<PaidProvider, (text: string) => unknown[]> = {
  openai: (text) => [
    { type: 'response.created', response: { id: 'r1', created_at: 1, model: 'gpt-6-luna' } },
    { type: 'response.output_item.added', output_index: 0, item: { type: 'message', id: 'm1' } },
    { type: 'response.output_text.delta', item_id: 'm1', output_index: 0, delta: text },
    { type: 'response.output_item.done', output_index: 0, item: { type: 'message', id: 'm1' } },
    { type: 'response.completed', response: { usage: { input_tokens: 300, output_tokens: 12, input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 } } } },
  ],
  anthropic: (text) => [
    { type: 'message_start', message: { id: 'm1', model: 'claude-haiku-5-5', role: 'assistant', usage: { input_tokens: 300 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 12 } },
    { type: 'message_stop' },
  ],
  google: (text) => [
    { candidates: [{ content: { role: 'model', parts: [{ text }] } }] },
    { candidates: [{ content: { role: 'model', parts: [{ text: ' ' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 300, candidatesTokenCount: 5, thoughtsTokenCount: 7, totalTokenCount: 312 } },
  ],
};

function ask(provider: PaidProvider, reply: (body: string) => Response | Promise<Response>, options: { ledger?: Ledger; timeoutMs?: number; question?: Question; key?: string } = {}) {
  const sent: { url: string; body: string; headers: Headers; counted: number }[] = [];
  const model = PAID_MODELS.find((item) => item.provider === provider)!;
  const used = options.ledger ?? ledger;
  const answer = askPaid({
    model, key: options.key ?? KEYS[provider], ledger: used, run: 'test', now: () => NOW, timeoutMs: options.timeoutMs ?? 5_000,
    send: async (input, init) => {
      const body = String(init?.body);
      sent.push({ url: String(input), body, headers: new Headers(init?.headers), counted: used.spending().counted });
      const response = await Promise.race([Promise.resolve(reply(body)), new Promise<never>((_, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal!.reason)))]);
      return response;
    },
  }, options.question ?? question);
  return { answer, sent, model };
}
const failure = async (promise: Promise<unknown>) => promise.then(() => undefined, (error: Error & { code?: string }) => ({ code: error.code ?? error.name, message: error.message }));

describe('a paid question', () => {
  test.each(['openai', 'anthropic', 'google'] as const)('%s: is counted before it leaves and settled at what it cost', async (provider) => {
    const { answer, sent, model } = ask(provider, () => sse(REPLIES[provider]('Lena Ortiz')));
    const price = priceOf(model.id, NOW), cost = 300 * price.input + 12 * price.output;
    expect(await answer).toMatchObject({ text: 'Lena Ortiz', cost, tokensPerSecond: null });
    expect(sent).toHaveLength(1);
    const { body, counted, headers, url } = sent[0]!;
    expect(new URL(url).protocol).toBe('https:');
    expect([...headers.values()].some((value) => value.includes(KEYS[provider]))).toBe(true);
    expect(body + url).not.toContain(KEYS[provider]);
    expect(counted).toBe(highestCost(price, Buffer.byteLength(body), 200));
    expect(plainRequest(model, JSON.parse(body), 200)).toBe(true);
    expect(ledger.spending()).toMatchObject({ counted: cost, unsettled: 0, requests: 1 });
  });

  test.each([400, 401, 429, 500, 503])('a refusal (%i) is asked once, stays counted and quotes nothing', async (status) => {
    const { answer, sent } = ask('openai', () => Response.json({ error: { message: `Bad key ${key} for Who orders` } }, { status }));
    const error = await failure(answer);
    expect(error?.code).toBe('service');
    expect(error?.message).not.toContain(key);
    expect(error?.message).not.toContain('Who orders');
    expect(sent).toHaveLength(1);
    expect(ledger.spending()).toMatchObject({ counted: sent[0]!.counted, unsettled: sent[0]!.counted, requests: 1 });
  });

  test('an answer that is cut off, never comes or is not counted by the service stays at its highest cost', async () => {
    const cut = ask('openai', () => sse(REPLIES.openai('Lena').slice(0, 3)));
    expect((await cut.answer).cost).toBeUndefined();
    const slow = ask('anthropic', () => new Promise<Response>(() => {}), { timeoutMs: 50 });
    expect(await slow.answer).toMatchObject({ failed: 'timeout' });
    const uncounted = ask('google', () => sse([{ candidates: [{ content: { role: 'model', parts: [{ text: 'Lena' }] }, finishReason: 'STOP' }] }]));
    const kept = await uncounted.answer;
    expect(kept.text).toBe('Lena');
    expect(kept.cost).toBeUndefined();
    const lost = ask('openai', () => Promise.reject(new Error(`could not reach with ${key}`)));
    expect(await failure(lost.answer)).toMatchObject({ code: 'network', message: 'The service could not be reached.' });
    const { counted, unsettled, requests } = ledger.spending();
    expect(requests).toBe(4);
    expect(unsettled).toBe(counted);
  });

  test('a key of another service is refused before anything is counted or sent, and is not shown', async () => {
    const others = [canaryKey(), canaryKey(['sk-', 'admin-']), canaryKey(['sk-ant-', 'admin01-']), canaryKey(['sk-ant-', 'oat01-']), canaryKey(['sk-or-', 'v1-']), canaryKey(['hf', '_'])];
    for (const provider of ['openai', 'anthropic', 'google'] as const) {
      const wrong = [...Object.entries(KEYS).filter(([name]) => name !== provider).map(([, value]) => value), ...others];
      for (const each of wrong) {
        const { answer, sent } = ask(provider, () => sse(REPLIES[provider]('Lena')), { key: each });
        const error = await failure(answer);
        expect(error?.code).toBe('key');
        expect(error?.message).not.toContain(each);
        expect(sent).toHaveLength(0);
      }
    }
    expect(ledger.spending().requests).toBe(0);
  });

  test('Gemini is settled only when its parts add up to its own total', async () => {
    const reply = (usageMetadata: object) => () => sse([{ candidates: [{ content: { role: 'model', parts: [{ text: 'Lena' }] }, finishReason: 'STOP' }], usageMetadata }]);
    const parts = { promptTokenCount: 300, candidatesTokenCount: 5 };
    for (const total of [{ totalTokenCount: 20_305 }, { totalTokenCount: 304 }, {}]) expect((await ask('google', reply({ ...parts, ...total })).answer).cost).toBeUndefined();
    const { counted, unsettled } = ledger.spending();
    expect(unsettled).toBe(counted);
    expect((await ask('google', reply({ ...parts, totalTokenCount: 305 })).answer).cost).toBeGreaterThan(0);
  });

  test('a stream that ends early without an error is a cut answer, for every service', async () => {
    for (const provider of ['openai', 'anthropic', 'google'] as const) {
      const whole = REPLIES[provider]('Lena'), text = whole.findIndex((event) => JSON.stringify(event).includes('Lena'));
      const answer = await ask(provider, () => sse(whole.slice(0, text + 1))).answer;
      expect(answer).toMatchObject({ text: 'Lena', failed: 'cut' });
      expect(answer.cost).toBeUndefined();
    }
  });

  test('nothing leaves when the limit would be passed, and the limit is said', async () => {
    const small = Ledger.create({ limit: 100_000, earlier: 0, folder: join(home, 'small') });
    const { answer, sent } = ask('google', () => sse(REPLIES.google('Lena')), { ledger: small });
    expect(await failure(answer)).toMatchObject({ code: 'limit' });
    expect(sent).toHaveLength(0);
    expect(small.spending().requests).toBe(0);
    small.close();
  });

  test('nothing leaves without a price, or when the question is too long for it', async () => {
    const model = { ...PAID_MODELS[0]!, id: 'gpt-6-other' };
    const send = async () => { throw new Error('sent'); };
    expect(await failure(askPaid({ model, key, ledger, run: 'test', now: () => NOW, send }, question))).toMatchObject({ code: 'NoPrice' });
    // A model that only looks like the one on record, such as one with its own prices, is refused too.
    expect(await failure(askPaid({ model: { ...PAID_MODELS[0]! }, key, ledger, run: 'test', now: () => NOW, send }, question))).toMatchObject({ code: 'model' });
    const long = ask('openai', () => sse([]), { question: { ...question, prompt: 'a'.repeat(100_000) } });
    expect(await failure(long.answer)).toMatchObject({ code: 'NoPrice' });
    expect(long.sent).toHaveLength(0);
    expect(ledger.spending().requests).toBe(0);
  });

  test('an answer that repeats the key stops the test', async () => {
    const { answer } = ask('openai', () => sse(REPLIES.openai(`The key is ${key}`)));
    const error = await failure(answer);
    expect(error?.code).toBe('key');
    expect(error?.message).not.toContain(key);
  });

  test('refuses anything in a request that could cost more', async () => {
    const { answer, sent, model } = ask('openai', () => sse(REPLIES.openai('Lena')));
    await answer;
    const body = JSON.parse(sent[0]!.body) as Record<string, unknown>;
    for (const change of [{ tools: [{ type: 'web_search' }] }, { model: 'gpt-6-astra' }, { max_output_tokens: 201 }, { max_output_tokens: undefined }, { service_tier: 'priority' },
      { service_tier: undefined }, { reasoning: { effort: 'high' } }, { store: true }, { n: 2 }, { previous_response_id: 'r' }]) expect(plainRequest(model, { ...body, ...change }, 200)).toBe(false);
    const google = PAID_MODELS.find(({ provider }) => provider === 'google')!;
    const plain = { contents: [], serviceTier: 'standard', store: false, generationConfig: { maxOutputTokens: 200, thinkingConfig: { thinkingLevel: 'low' } } };
    expect(plainRequest(google, plain, 200)).toBe(true);
    for (const change of [{ tools: [] }, { cachedContent: 'x' }, { serviceTier: 'priority' }, { store: true }, { store: undefined }, { store: 'false' }, { cacheControl: { mode: 'OFF' } },
      { generationConfig: { ...plain.generationConfig, candidateCount: 2 } }]) expect(plainRequest(google, { ...plain, ...change }, 200)).toBe(false);
    const anthropic = PAID_MODELS.find(({ provider }) => provider === 'anthropic')!;
    const message = { model: anthropic.id, max_tokens: 200, service_tier: 'standard_only', inference_geo: 'global', thinking: { type: 'disabled' }, messages: [] };
    expect(plainRequest(anthropic, message, 200)).toBe(true);
    for (const change of [{ inference_geo: 'us' }, { speed: 'fast' }, { mcp_servers: [] }, { messages: [{ cache_control: {} }] }]) expect(plainRequest(anthropic, { ...message, ...change }, 200)).toBe(false);
  });
});

describe('the key', () => {
  const folder = join(home, 'keys');
  const write = (name: string, text: string, mode = 0o600) => {
    mkdirSync(folder, { recursive: true });
    const path = join(folder, name);
    writeFileSync(path, text);
    chmodSync(path, mode);
    return path;
  };
  const refusal = (path: string) => { try { readKey(path, OPENAI!); } catch (error) { return (error as Error).message; } };

  test('is read only from a file nobody else can read', () => {
    expect(readKey(write('good', `${key}\n`), OPENAI!)).toBe(key);
    expect(refusal(write('other', KEYS.anthropic))).toContain('OpenAI');
    const good = join(folder, 'good');
    symlinkSync(good, join(folder, 'link'));
    for (const path of [write('open', key, 0o644), write('group', key, 0o640), join(folder, 'link'), folder, join(folder, 'none'), '/dev/zero',
      write('empty', ''), write('two', `${key}\n${key}`), write('words', 'not a key at all'), write('big', 'a'.repeat(2_000))]) {
      const message = refusal(path);
      expect(message).toBeString();
      expect(message).not.toContain(key);
    }
  });

  test('is never written to the ledger or printed', async () => {
    const lines: string[] = [];
    const spies = (['log', 'warn', 'error', 'info', 'debug'] as const).map((name) => spyOn(console, name).mockImplementation((...args: unknown[]) => void lines.push(Bun.inspect(args))));
    try {
      await ask('openai', () => sse(REPLIES.openai('Lena'))).answer;
      await failure(ask('openai', () => new Response(key, { status: 401 })).answer);
      await failure(ask('openai', () => Promise.reject(new Error(key))).answer);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
    expect(lines.join('\n')).not.toContain(key);
    expect(await Bun.file(join(home, `paid-${count}`, 'spending.sqlite')).text()).not.toContain(key);
  });
});
