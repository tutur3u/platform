// What a person reads when a model was paid for and gave no answer. Everything is invented.
import { afterEach, expect, spyOn, test } from 'bun:test';
import { LumenError } from '../src/errors';
import { answerCharges } from '../src/generate/answer-charges';
import { startServer, TOKEN_HEADER } from '../src/server/server';
import { api, ApiError } from '../src/ui/api';
import { createTranslator } from '../src/ui/i18n';
import { NoAnswer, noAnswer, type Spent } from '../src/usage/no-answer';
import { closeAll, open, settled, wire, WIRE } from './fixtures/answer-wire';

afterEach(closeAll);
const says = (language: 'en' | 'vi', code: string, spent?: Spent, detail?: string) => createTranslator(language).errorMessage(new ApiError(code, detail, spent));
const CODES = ['generation_empty', 'file_sent_most', 'model_output_limit', 'provider_filtered', 'provider_timeout', 'provider_error'];

test('it says that no answer came and what that cost, in both languages', () => {
  expect(says('en', 'generation_empty', { costUsd: 0.02 })).toBe('No complete answer came. This attempt cost about $0.02.');
  expect(says('en', 'generation_empty', { costUsd: 0.02, atLeast: 1 })).toBe('No complete answer came. This attempt cost at least $0.02.');
  expect(says('en', 'generation_empty', { costUsd: null })).toBe('No complete answer came. What this attempt cost is not known.');
  expect(says('vi', 'generation_empty', { costUsd: 0.02 })).toMatch(/^Không có câu trả lời hoàn chỉnh\. Lần hỏi này tốn khoảng 0,02\s\$\.$/);
  expect(says('en', 'file_sent_most', { costUsd: 0.02 })).toEndWith('Ask for less at once, or ask again. This attempt cost about $0.02.');
  // A model on this computer costs nothing, and other places say what they always said.
  for (const spent of [undefined, { costUsd: 0 }]) expect(says('en', 'generation_empty', spent)).toBe('The model returned nothing usable. Try again, or choose another model.');
});

test('every other reason stays, and the cost is a sentence of its own behind it', () => {
  for (const language of ['en', 'vi'] as const) {
    for (const code of CODES.slice(1)) {
      const plain = says(language, code);
      for (const spent of [undefined, { costUsd: 0 }]) expect(says(language, code, spent)).toBe(plain);
      const [about, unknown] = [says(language, code, { costUsd: 0.02 }), says(language, code, { costUsd: null })];
      expect(about).toStartWith(plain);
      expect(about.slice(plain.length)).toMatch(language === 'en' ? /^\.? This attempt cost about \$0\.02\.$/ : /^\.? Lần hỏi này tốn khoảng 0,02\s\$\.$/);
      expect(unknown.slice(plain.length)).toMatch(language === 'en' ? /^\.? What this attempt cost is not known\.$/ : /^\.? Chưa rõ lần hỏi này tốn bao nhiêu\.$/);
      expect(about).not.toContain('..');
    }
  }
  expect(says('en', 'provider_error', { costUsd: 0.02, atLeast: 1 }, 'HTTP 503')).toBe('The provider could not be reached or returned an error: HTTP 503. This attempt cost at least $0.02.');
  expect(says('vi', 'provider_error', { costUsd: null }, 'HTTP 503')).toBe('Không kết nối được hoặc nhà cung cấp báo lỗi: HTTP 503. Chưa rõ lần hỏi này tốn bao nhiêu.');
});

test('only an error that says there is no answer gets the cost, and only when something was asked', async () => {
  let asked = 0;
  const cost = async () => { asked += 1; return { costUsd: 0.02 }; };
  for (const code of CODES) {
    const before = new LumenError(code, 504, 'HTTP 504');
    const error = await noAnswer(before, cost);
    expect(error).toBeInstanceOf(NoAnswer);
    expect(error).toMatchObject({ code, status: 504, detail: 'HTTP 504', message: before.message, spent: { costUsd: 0.02 } });
    expect(await noAnswer(before, async () => undefined)).toBe(before);
  }
  expect(asked).toBe(CODES.length);
  // Every other one goes on at once, such as a stop.
  for (const other of [new LumenError('cancelled'), new LumenError('provider_key_echoed', 502), new LumenError('reply_stopped', 409), new Error('provider_error')]) expect(await noAnswer(other, cost)).toBe(other);
  expect(asked).toBe(CODES.length);
});

test('a person who stopped an answer waits for no cost', async () => {
  let ended = 0;
  const charges = answerCharges(async () => { ended += 1; return undefined; });
  charges.add({ inputTokens: 10, outputTokens: 5, totalTokens: 15, costUsd: 0.02 });
  const late = new LumenError('provider_timeout', 504);
  expect(await charges.failed(late, true)).toBe(late);
  expect(ended).toBe(0);
  // A model that takes too long by itself is another matter.
  expect(await charges.failed(late, false)).toMatchObject({ code: 'provider_timeout', spent: { costUsd: 0.02 } });
  expect(ended).toBe(1);
});

test('time that runs out between two requests is a time-out with its cost, once something was asked', async () => {
  const late = new DOMException('The operation timed out.', 'TimeoutError');
  const charges = answerCharges(async () => undefined);
  expect(await charges.failed(late)).toBe(late);
  charges.add({ inputTokens: 10, outputTokens: 5, totalTokens: 15, costUsd: 0.02 });
  expect(await charges.failed(late)).toMatchObject({ code: 'provider_timeout', status: 504, spent: { costUsd: 0.02 } });
  // A stop stays a stop, whatever ended first.
  expect(await charges.failed(late, true)).toBe(late);
  const stop = new DOMException('The operation was aborted.', 'AbortError');
  expect(await charges.failed(stop)).toBe(stop);
});

const FILTERED = { candidates: [{ content: { role: 'model', parts: [] }, finishReason: 'SAFETY' }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 } };
const gone = () => { throw Object.assign(new Error('gone'), { code: 'ENOTFOUND' }); };

test('the first message is part of what a failed answer cost', async () => {
  const lines: ReturnType<typeof wire>[] = [];
  const { app, send, usage } = await open('google', () => { const line = wire('google'); lines.push(line); return line.response(); });
  const reply = await send('standard', { opening: true });
  await settled(() => lines.length === 2);
  for (const line of lines) { line.raw(FILTERED); line.close(); }
  const ended = (await reply.until()).at(-1);
  expect(usage()).toHaveLength(2);
  const { paid, least } = app.db.query<{ paid: number; least: number }, []>('SELECT sum(cost_nanos) / 1e9 AS paid, min(cost_nanos) AS least FROM ai_usage').get()!;
  expect(least).toBeGreaterThan(0);
  expect(ended).toEqual({ type: 'error', code: 'provider_filtered', spent: { costUsd: expect.closeTo(paid, 9) } });
});

test.each([false, true])('without a connection nothing left, so nothing is said about a cost (with a first message: %s)', async (opening) => {
  const { calls, send } = await open('google', gone);
  expect((await (await send('standard', { opening })).until()).at(-1)).toEqual({ type: 'error', code: 'provider_error' });
  expect(calls).toHaveLength(opening ? 2 : 1);
});

test('a question outside a chat says it too, through the server', async () => {
  let reply = (): Response => Response.json(FILTERED);
  const { app } = await open('google', () => reply());
  const token = 'invented-token';
  const server = startServer({ port: 0, token, routes: app.routes, assets: {} });
  const real = globalThis.fetch;
  const spy = spyOn(globalThis, 'fetch').mockImplementation((async (path: string, init: RequestInit) =>
    real(`http://127.0.0.1:${server.port}${path}`, { ...init, headers: { ...init.headers as Record<string, string>, [TOKEN_HEADER]: token } })) as unknown as typeof fetch);
  const ask = () => api('/api/collections/default-notes/ask', { method: 'POST', body: { provider: 'google', model: WIRE.google!.model, question: 'Which tree?' } }).then(() => undefined, (error: unknown) => error);
  try {
    const error = await ask();
    // Taken before the checks: Bun's toMatchObject puts its closeTo in the place of the number it checked.
    const said = createTranslator('en').errorMessage(error);
    const { paid } = app.db.query<{ paid: number }, []>('SELECT sum(cost_nanos) / 1e9 AS paid FROM ai_usage').get()!;
    expect(paid).toBeGreaterThan(0);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ code: 'provider_filtered', spent: { costUsd: expect.closeTo(paid, 9) } });
    expect(said).toMatch(/ This attempt cost about \$0\.0\d+\.$/);
    // The detail still comes along, and an error without a cost has none.
    reply = () => new Response(null, { status: 503 });
    expect(await ask()).toMatchObject({ code: 'provider_error', detail: 'HTTP 503', spent: { costUsd: null } });
    reply = gone;
    expect((await ask() as ApiError).spent).toBeUndefined();
    reply = () => new Response(null, { status: 401 });
    expect(await ask()).toMatchObject({ code: 'provider_auth', spent: undefined });
  } finally {
    spy.mockRestore();
    server.stop(true);
  }
});
