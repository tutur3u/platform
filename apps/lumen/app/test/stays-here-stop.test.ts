// "Stays on this Mac" is turned on while something is on its way to another computer. Every service, key and record here is invented,
// and the only real connections are to a server that the test itself opens on this computer.
import { afterEach, describe, expect, test } from 'bun:test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import type { ChatDetail } from '../src/chat/types';
import type { RawDetail, RawInput } from '../src/data/raw-types';
import type { IndexStatus } from '../src/embeddings/types';
import type { Fetch } from '../src/net/pinned-fetch';
import { dispatch } from '../src/server/router';
import { Outgoing } from '../src/shared/outgoing';
import type { LocalProject } from '../src/workspaces/catalog';
import { fakeGoogle } from './fake-google';
import { type Event, has, PRICED, sentAs, type SentRequest, wire, WIRE } from './fixtures/answer-wire';
import { canaryKey, memoryKeychain, temporaryHome } from './helpers';

const STOPPED = 'stays_here_stopped';
const cleanup: (() => unknown)[] = [];
afterEach(async () => { while (cleanup.length) await cleanup.pop()!(); });
const until = async (ready: () => unknown) => { for (let turn = 0; turn < 600; turn += 1) { if (await ready()) return; await Bun.sleep(5); } throw new Error('Nothing came'); };
/** Long enough for work that begins by itself to show. */
const quiet = () => Bun.sleep(700);

describe('a real connection', () => {
  function setup(answer: (request: Request) => Response | Promise<Response>) {
    const server = Bun.serve({ port: 0, hostname: '127.0.0.1', idleTimeout: 30, fetch: answer });
    cleanup.push(() => server.stop(true));
    const state = { here: false };
    const outgoing = new Outgoing(() => state.here);
    return { state, outgoing, send: outgoing.through(undefined), url: `http://127.0.0.1:${server.port}/`, stop: () => { state.here = true; outgoing.stop(); } };
  }

  test('a prepared request is refused after the project becomes local only', async () => {
    let received = 0;
    const { send, url, stop } = setup(() => {
      received++;
      return new Response('received');
    });
    const request = () => send(url, { method: 'POST', body: 'synthetic note' });
    expect(await (await request()).text()).toBe('received');
    expect(received).toBe(1);
    stop();
    await expect(request()).rejects.toMatchObject({ code: 'project_stays_here' });
    expect(received).toBe(1);
  });

  test('ends in the middle of an upload, and the rest never arrives', async () => {
    const got = { bytes: 0, whole: false };
    let gone = false;
    const { send, url, stop } = setup(async (request) => {
      request.signal.addEventListener('abort', () => { gone = true; });
      try { for await (const part of request.body!) got.bytes += part.length; got.whole = true; } catch { gone = true; }
      return new Response('read');
    });
    const part = new Uint8Array(64 * 1024);
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({ async pull(controller) { await Bun.sleep(5); if (sent >= 200) return controller.close(); sent += 1; controller.enqueue(part); } });
    const reply = send(url, { method: 'POST', body, duplex: 'half' } as RequestInit).then(() => 'answered', (error: { code?: string }) => error.code);
    await until(() => got.bytes > 0);
    stop();
    expect(await reply).toBe(STOPPED);
    await until(() => gone);
    const { bytes } = got;
    await Bun.sleep(100);
    expect(got).toEqual({ bytes, whole: false });
    expect(bytes).toBeLessThan(200 * part.length);
  }, 20_000);

  test('ends in the middle of a reply, and nothing new goes out', async () => {
    let asked = 0;
    let gone = false;
    const { send, url, stop, state } = setup(() => {
      asked += 1;
      return new Response(new ReadableStream({ start: (controller) => controller.enqueue(new TextEncoder().encode('first words')), cancel: () => { gone = true; } }));
    });
    const response = await send(url);
    expect(response.url).toBe(url);
    const reader = response.body!.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toBe('first words');
    const rest = reader.read().then(() => 'more', (error: { code?: string }) => error.code);
    stop();
    expect(await rest).toBe(STOPPED);
    await until(() => gone);
    expect(await send(url).then(() => 'answered', (error: { code?: string }) => error.code)).toBe('project_stays_here');
    expect(asked).toBe(1);
    // Turned off again, only what is asked anew goes out.
    state.here = false;
    await (await send(url)).body!.cancel();
    expect(asked).toBe(2);
  }, 20_000);
});

interface Call extends SentRequest { host: string; signal: AbortSignal }

/** The whole app. `reply` answers for every service and for Ollama at every address, where the model is already loaded. */
async function open(reply: (call: Call, count: number) => Response | Promise<Response>, autopilot = false) {
  const temporary = temporaryHome();
  const calls: Call[] = [];
  const answer: Fetch = async (input, init = {}) => {
    const sent = sentAs(input, init);
    const call = { ...sent, host: new URL(sent.url).host, signal: init.signal! };
    calls.push(call);
    return reply(call, calls.length);
  };
  const hosts = new Set(Object.values(WIRE).map(({ host }) => host));
  // The list of models and prices is looked up too. It is not what these tests are about.
  const cloud: Fetch = async (input, init) => hosts.has(new URL(input instanceof Request ? input.url : input).host) ? answer(input, init) : new Response('', { status: 404 });
  const server: Fetch = async (input, init) => {
    const { pathname } = new URL(input instanceof Request ? input.url : input);
    if (pathname === '/api/show') return Response.json({ capabilities: ['completion', 'embedding'], details: { format: 'gguf' } });
    if (pathname === '/api/ps') return Response.json({ models: [{ name: 'small:latest', size: 1e9, context_length: 8_192 }] });
    if (pathname === '/api/tags') return Response.json({ models: [{ name: 'small:latest', size: 1e9 }] });
    if (pathname === '/api/generate') return Response.json({ done: true });
    return answer(input, init);
  };
  writeFileSync(join(temporary.home, 'model-catalog.json'), JSON.stringify({ updatedAt: Date.now(), models: PRICED }));
  const app = openApp(temporary.home, { keychain: memoryKeychain(), fetch: cloud, localFetch: server, logsPath: ':memory:', autopilot });
  cleanup.push(temporary.cleanup, app.close);
  for (const provider of ['openai', 'google']) await app.secrets.set(provider, canaryKey());
  app.store.createRecords('default-notes', [{ title: 'Willow', body: 'A tree at the pier' }]);
  const inside = <T>(project: string | undefined, method: string, path: string, body?: object) => dispatch(app.routes, new Request(`http://lumen.test/api/${path}`, {
    method, body: body && JSON.stringify(body), headers: { ...(body && { 'content-type': 'application/json' }), ...(project && { 'x-lumen-project': project }) } })) as Promise<T>;
  const call = <T>(method: string, path: string, body?: object) => inside<T>(undefined, method, path, body);
  const choose = async (provider: string, job = 'ask') => { app.store.setSetting(`default.${job}.provider`, provider); app.store.setSetting(`default.${job}.model`, WIRE[provider]!.model); };
  await call('GET', 'models/catalog');
  /** The switch, on or off. */
  const here = (on = true) => call('PUT', 'ai-scope', { here: on });
  const usage = () => app.db.query('SELECT error_code AS error FROM ai_usage').all();
  return { app, calls, call, inside, choose, here, usage };
}
type Opened = Awaited<ReturnType<typeof open>>;

async function ask(opened: Opened, provider: string) {
  const { call } = opened;
  const { id } = await call<{ id: string }>('POST', 'chat', { scope: { kind: 'all' } });
  const detail = () => call<ChatDetail>('GET', `chat/${id}`);
  const { scope } = (await detail()).thread;
  const reader = (await call<Response>('POST', `chat/${id}/send`, { question: 'Which tree?', provider, model: WIRE[provider]!.model, thinking: 'standard', observed: { scope, studio: [], latest: null } })).body!.getReader();
  const events: Event[] = [];
  const decoder = new TextDecoder();
  let rest = '';
  const read = async (enough: (events: Event[]) => boolean = () => false) => {
    while (!enough(events)) {
      const next = await Promise.race([reader.read(), Bun.sleep(6_000)]);
      if (!next) throw new Error(`Nothing came after ${JSON.stringify(events)}, asked ${JSON.stringify(opened.calls.map(({ url }) => url))}`);
      const { done, value } = next;
      if (done) break;
      const parts = (rest + decoder.decode(value, { stream: true })).split('\n');
      rest = parts.pop()!;
      events.push(...parts.filter(Boolean).map((line) => JSON.parse(line) as Event));
    }
    return events;
  };
  return { read, detail };
}
/** Ollama's own lines, of which the last never comes. A cloud answer is shown word by word, each once the space after it is there. */
const lines = (text: string) => new Response(new ReadableStream({ start: (controller) => controller.enqueue(new TextEncoder().encode(`${JSON.stringify({ message: { content: text } })}\n`)) }), { headers: { 'content-type': 'application/x-ndjson' } });
const elsewhere = ({ call }: Opened) => call('PUT', 'local-providers/ollama', { baseURL: 'http://192.168.4.20:11434/v1' });

describe('an answer in a chat', () => {
  test.each(['openai', 'google', 'ollama'])('from %s ends at once, keeps what is shown and stores none of it', async (provider) => {
    const pretend = wire(provider);
    const opened = await open(() => provider === 'ollama' ? lines('A willow by') : pretend.response());
    if (provider === 'ollama') await elsewhere(opened);
    await opened.choose(provider);
    const { read, detail } = await ask(opened, provider);
    if (provider !== 'ollama') { await until(() => opened.calls.length); pretend.start(); pretend.say('A willow by '); }
    await read(has('A willow by'));
    await opened.here();
    const events = await read();
    expect(events.at(-1)).toEqual({ type: 'error', code: STOPPED });
    expect(has('A willow by')(events)).toBe(true);
    expect(opened.calls[0]!.signal.aborted).toBe(true);
    expect((await detail()).turns).toEqual([]);
    expect(opened.usage()).toMatchObject([{ error: STOPPED }]);
    await opened.here(false);
    await quiet();
    expect(opened.calls).toHaveLength(1);
  }, 20_000);

  test('goes on with a model on this Mac, and in another project', async () => {
    let end!: () => void;
    const slow = () => new Response(new ReadableStream({ start: (controller) => {
      const say = (part: object) => controller.enqueue(new TextEncoder().encode(`${JSON.stringify(part)}\n`));
      say({ message: { content: 'A willow' } });
      end = () => { say({ message: { content: '' }, done: true, done_reason: 'stop', prompt_eval_count: 3, eval_count: 2 }); controller.close(); };
    } }), { headers: { 'content-type': 'application/x-ndjson' } });
    const pretend = wire('openai');
    const opened = await open(({ host }) => host === WIRE.openai!.host ? pretend.response() : slow());
    await opened.choose('ollama');
    const near = await ask(opened, 'ollama');
    await near.read(has('A willow'));
    await opened.here();
    end();
    expect((await near.read()).at(-1)).toMatchObject({ type: 'done' });

    await opened.here(false);
    await opened.choose('openai');
    const far = await ask(opened, 'openai');
    pretend.start();
    pretend.say('A willow ');
    await far.read(has('A willow'));
    const { id } = await opened.call<LocalProject>('POST', 'workspaces', { name: 'Harbour', project: 'Harbour' });
    await opened.inside(id, 'PUT', 'ai-scope', { here: true });
    pretend.end();
    expect((await far.read()).at(-1)).toMatchObject({ type: 'done' });
  }, 20_000);
});

test.each(['openai', 'google'])('records being made by %s: the request ends, and none is asked for again', async (provider) => {
  const opened = await open(() => new Promise<Response>(() => {}));
  await opened.choose(provider, 'generate');
  const reply = await opened.call<Response>('POST', 'collections/default-notes/generate/stream', { provider, model: WIRE[provider]!.model, instruction: 'Trees', count: 2 });
  const text = reply.text();
  await until(() => opened.calls.length);
  await opened.here();
  expect(JSON.parse((await text).trim().split('\n').at(-1)!)).toMatchObject({ type: 'error', code: STOPPED });
  await opened.here(false);
  await quiet();
  expect(opened.calls).toHaveLength(1);
  expect(opened.app.db.query("SELECT count(*) AS n FROM records WHERE data LIKE '%Willow%'").get()).toEqual({ n: 1 });
}, 20_000);

test.each([['openai', 'talk.mp3'], ['google', 'page.png']])('a file being read by %s stays unread', async (provider, name) => {
  for (const part of ['the upload', 'the reply']) {
    let begun = false;
    const opened = await open(() => {
      begun = true;
      return part === 'the upload' ? new Promise<Response>(() => {})
        : new Response(new ReadableStream({ start: (controller) => controller.enqueue(new TextEncoder().encode('{"text":"Half of it')) }), { headers: { 'content-type': 'application/json' } });
    });
    const { input } = await opened.call<{ input: RawInput }>('POST', 'data/raw', { collectionId: 'default-notes', source: 'file', name, value: Buffer.from('not a real file').toString('base64') });
    const before = await opened.call<RawDetail>('GET', `data/raw/${input.id}`);
    const reading = opened.call('POST', `data/raw/${input.id}/extract`, { provider, consent: true }).then(() => 'read', (error: { code?: string }) => error.code);
    await until(() => begun);
    await Bun.sleep(20);
    await opened.here();
    expect(await reading).toBe(STOPPED);
    const after = await opened.call<RawDetail>('GET', `data/raw/${input.id}`);
    expect(after).toEqual(before);
    expect(after.text).toBeFalsy();
    await opened.here(false);
    await quiet();
    expect(opened.calls).toHaveLength(1);
  }
}, 30_000);

describe('the index for search', () => {
  const vectors = ({ app }: Opened) => (app.db.query('SELECT count(*) AS n FROM embeddings').get() as { n: number }).n;

  test('a batch on its way to Google ends and is not saved, and off again asks for a new yes', async () => {
    const google = fakeGoogle();
    let release = () => {};
    const opened = await open(async ({ url, body }) => { await new Promise<void>((resolve) => { release = resolve; }); return google.fetch(url, { method: 'POST', body }); });
    await opened.call('POST', 'embeddings/cloud', { provider: 'google', model: 'gemini-embedding-2', consent: true });
    const index = opened.call<{ indexed: number; stopped?: boolean }>('POST', 'embeddings/index', {});
    await until(() => opened.calls.length);
    await opened.here();
    expect(await index).toMatchObject({ indexed: 0, stopped: true });
    release();
    await opened.here(false);
    await quiet();
    expect([opened.calls.length, vectors(opened)]).toEqual([1, 0]);
    // It had left, so it is counted.
    expect(opened.usage()).toHaveLength(1);
  }, 20_000);

  test('a server elsewhere gets no records again before a person starts it anew', async () => {
    const opened = await open(({ body }) => Response.json({ embeddings: (JSON.parse(body) as { input: string[] }).input.map(() => [1, 2]) }), true);
    const status = () => opened.call<IndexStatus>('GET', 'embeddings/status');
    const start = () => opened.call('POST', 'embeddings/index', {});
    await elsewhere(opened);
    await opened.call('PUT', 'settings', { values: { 'embeddings.provider': 'ollama', 'embeddings.model': 'tiny-embed' } });
    await start();
    expect(opened.calls.every(({ host }) => host === '192.168.4.20:11434')).toBe(true);
    await opened.here();
    await opened.here(false);
    opened.calls.length = 0;
    opened.app.store.createRecords('default-notes', [{ title: 'Alder', body: 'Written later' }]);
    await Bun.sleep(3_000);
    expect(opened.calls).toEqual([]);
    expect(await status()).toMatchObject({ state: 'waiting', reason: 'embeddings_elsewhere' });
    await start();
    expect(opened.calls.map(({ host }) => host)).toEqual(['192.168.4.20:11434']);
    expect(await status()).toMatchObject({ state: 'ready' });
    // From then on it goes on by itself, as before.
    opened.app.store.createRecords('default-notes', [{ title: 'Birch', body: 'Later still' }]);
    await until(() => opened.calls.length === 2);
  }, 30_000);
});
