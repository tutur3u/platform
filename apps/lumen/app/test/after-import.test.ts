import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import { LumenError } from '../src/errors';
import { FOLLOW } from '../src/mind/after-import';
import type { ImportResult } from '../src/mind/import-result';
import { LOCAL_PROVIDERS, setLocalBaseURL } from '../src/llm/local';
import { termsOf } from '../src/mind/readers';
import type { MindStatus } from '../src/mind/types';
import { dispatch } from '../src/server/router';
import type { Work } from '../src/work/types';
import { memoryKeychain, temporaryHome } from './helpers';

type Asked = { provider: string; system: string; hold?: (most: number | null) => (cost: number | null) => void };
let data: ReturnType<typeof temporaryHome>;
let files: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
let asked: string[];
let readBy: string[];
let made: number[];
let cost: number;
let now: number;
/** Runs while a model reads. */
let meanwhile: () => unknown;
/** Whether the model is taken by something else, so that nothing leaves. */
let busy: boolean;

beforeEach(() => {
  [data, files, asked, readBy, made, cost, now, meanwhile, busy] = [temporaryHome(), temporaryHome(), [], [], [], 0, Date.now(), () => {}, false];
  open();
});
function open() {
  app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  Object.assign(app.mind, { now: () => now });
  Object.assign(app.generation, { workspaceText: async (request: Asked) => {
    if (busy) throw new LumenError('generation_busy', 409);
    const links = request.system.includes('suggestions');
    asked.push(links ? 'links' : 'brief');
    readBy.push(request.provider);
    const settle = request.hold?.(cost);
    await meanwhile();
    settle?.(cost);
    return { text: links ? '{"suggestions": []}' : '{"summary": "A press.", "points": [], "questions": [], "steps": []}', model: 'gemini-test' };
  } });
  app.mind.questions = { about: () => [], make: async (records) => { made.push(records.size); } };
}
const reopen = () => { app.close(); open(); };
afterEach(() => { app.close(); data.cleanup(); files.cleanup(); });

const call = <T,>(method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, {
  method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
})) as Promise<T>;
const choose = (provider = 'google', model = 'gemini-test') => { app.store.setSetting('default.ask.provider', provider); app.store.setSetting('default.ask.model', model); };
const status = () => call<MindStatus>('GET', '/api/mind/status');
/** Start, as the card sends it: with what it showed. */
const start = ({ ai, settings }: MindStatus) => call('PUT', '/api/mind/settings', { ai: true, seen: termsOf(ai.models, settings) });
const stop = () => call('POST', '/api/work', { id: 'think', action: 'stop' });
const root = () => realpathSync(files.home);
const put = (path: string, text: string) => { mkdirSync(join(root(), path, '..'), { recursive: true }); writeFileSync(join(root(), path), text); };
/** Two files: fewer than would be worth a request at any other time. */
const connect = async () => { put('Factory/a.md', 'The press runs at night.'); put('Factory/b.md', 'The press is oiled on Fridays.'); await call('POST', '/api/mind/sources', { paths: [join(root(), 'Factory')] }); };
/** Passes nobody asked for, as the clock starts them. */
const passes = async (n = 6) => { for (let i = 0; i < n; i += 1) await app.mind.run(); };
const result = async () => (await call<{ result: ImportResult | null }>('GET', '/api/mind/import')).result;
const work = async () => (await call<Work>('GET', '/api/work')).jobs;

test('without a yes no model reads anything, and the questions that need none are looked for once', async () => {
  choose();
  await connect();
  await passes();
  expect(asked).toEqual([]);
  expect(made).toEqual([2]);
  expect(await work()).toEqual([]);
  expect(await result()).toMatchObject({ read: 2, over: false });
});

test('with a yes, given before or after the import, connections and the summary follow at once, and then it is over', async () => {
  choose();
  await connect();
  await passes(1);
  await call('PUT', '/api/mind/settings', { ai: true });
  await passes();
  expect([...asked].sort()).toEqual(['brief', 'links']);
  expect(made).toEqual([2, 2]);
  expect(await result()).toMatchObject({ over: true });
  // One changed file in the same folder is no import, so it waits for company again.
  now += 3_600_000;
  put('Factory/a.md', 'The press runs in the morning.');
  await passes();
  expect(asked).toHaveLength(2);
});

test('after a deletion the new picture waits for more of them, also when an import follows at once', async () => {
  choose();
  await call('PUT', '/api/mind/settings', { ai: true });
  await connect();
  await passes();
  expect([...asked].sort()).toEqual(['brief', 'links']);
  const { id } = app.db.query('SELECT id FROM records WHERE deleted = 0 LIMIT 1').get() as { id: string };
  const { token } = await call<{ token: string }>('GET', `/api/records/${id}/erase`);
  await call('POST', `/api/records/${id}/erase`, { token, confirm: true });
  put('Office/a.md', 'The office opens at eight.');
  put('Office/b.md', 'The office closes at five.');
  await call('POST', '/api/mind/sources', { paths: [join(root(), 'Office')] });
  await passes();
  expect([...asked].sort()).toEqual(['brief', 'links', 'links']);
  now += 21 * 60_000;
  await passes();
  expect(asked.filter((kind) => kind === 'brief')).toHaveLength(2);
});

test('while it goes on it is one job with its progress, and Stop holds until the person starts it again', async () => {
  choose();
  await connect();
  app.mind.configure({ ai: true });
  const seen: object[] = [];
  meanwhile = () => seen.push(...app.mind.after.progress ? [{ ...app.mind.after.progress }] : []);
  await passes(1);
  expect(seen[0]).toEqual({ done: 0, total: 2 });
  await call('POST', '/api/mind/sources', { paths: [(put('Harbour/c.md', 'Boats leave at six.'), join(root(), 'Harbour'))] });
  meanwhile = stop;
  const before = asked.length;
  await passes();
  expect(asked).toHaveLength(before + 1);
  meanwhile = () => {};
  now += 3_600_000;
  await passes();
  reopen();
  now += 86_400_000;
  await passes();
  expect(asked).toHaveLength(before + 1);
  expect(await work()).toEqual([]);
  await start(await status());
  await passes();
  expect(asked.length).toBeGreaterThan(before + 1);
});

test('Stop pressed just as a request ended, with no job in the list, still switches it off', async () => {
  choose();
  await call('PUT', '/api/mind/settings', { ai: true });
  expect(await work()).toEqual([]);
  await stop();
  expect((await status()).settings.ai).toBe(false);
});

test('Stop is offered while it waits for tomorrow, and holds then too', async () => {
  choose();
  await connect();
  await call('PUT', '/api/mind/settings', { ai: true, aiDaily: 1 });
  await passes();
  expect(await work()).toMatchObject([{ why: 'limit', can: ['stop'] }]);
  await stop();
  now += 86_400_000;
  await passes();
  expect(asked).toHaveLength(1);
  expect(await work()).toEqual([]);
});

test('Start says what the card showed: when any of it changed, nothing starts', async () => {
  choose('ollama', 'gemma4:e4b');
  await connect();
  await passes(1);
  const shown = await status();
  expect(shown.ai.models.other).toMatchObject({ provider: 'ollama', place: 'device' });
  const changes: [() => unknown, () => unknown][] = [
    [() => choose(), () => choose('ollama', 'gemma4:e4b')],
    [() => choose('ollama', 'gemma4:e2b'), () => choose('ollama', 'gemma4:e4b')],
    [() => app.mind.configure({ aiDaily: 50 }), () => app.mind.configure({ aiDaily: 10 })],
    [() => app.mind.configure({ aiDailyUsd: null }), () => app.mind.configure({ aiDailyUsd: 1 })],
    [() => app.mind.configure({ aiChats: true }), () => app.mind.configure({ aiChats: false })],
  ];
  for (const [change, back] of changes) {
    change();
    await expect(start(shown)).rejects.toMatchObject({ code: 'mind_terms_changed', status: 409 });
    await passes(2);
    expect([asked.length, app.mind.settings().ai]).toEqual([0, false]);
    back();
  }
  await start(shown);
  await passes();
  expect(new Set(readBy)).toEqual(new Set(['ollama']));
});

test('the yes holds for the provider and the place it was given for, and is asked for again after a change', async () => {
  choose('ollama', 'gemma4:e4b');
  await connect();
  await start(await status());
  await passes(1);
  const local = readBy.length;
  expect(local).toBeGreaterThan(0);
  const more = async (name: string) => { put(`${name}/a.md`, `${name} one.`); put(`${name}/b.md`, `${name} two.`); await call('POST', '/api/mind/sources', { paths: [join(root(), name)] }); await passes(3); };
  choose();
  await more('Harbour');
  expect(readBy).toHaveLength(local);
  expect((await status()).ai.state).toBe('ask');
  expect(await work()).toMatchObject([{ state: 'attention', why: 'ask', can: ['stop', 'close'] }]);
  await start(await status());
  await passes(3);
  expect(readBy.slice(local)).toContain('google');
  // Another model of the same provider needs no new yes, and neither does one on this computer.
  choose('google', 'gemini-other');
  expect((await status()).ai.state).not.toBe('ask');
  choose('ollama', 'gemma4:e4b');
  expect((await status()).ai.state).not.toBe('ask');
  choose('openai', 'gpt-test');
  expect((await status()).ai.state).toBe('ask');
  await start(await status());
  // The new yes took the place of the one before.
  choose();
  expect((await status()).ai.state).toBe('ask');
  const before = readBy.length;
  reopen();
  await more('Quay');
  expect(readBy).toHaveLength(before);
});

test('a server that moves to another computer in the network is asked about again', async () => {
  const ollama = LOCAL_PROVIDERS.find(({ id }) => id === 'ollama')!;
  choose('ollama', 'gemma4:e4b');
  setLocalBaseURL(app.store, ollama, 'http://192.168.1.20:11434/v1');
  await start(await status());
  expect((await status()).ai.state).not.toBe('ask');
  await connect();
  setLocalBaseURL(app.store, ollama, 'http://192.168.1.21:11434/v1');
  await passes(3);
  expect(asked).toEqual([]);
  expect((await status()).ai.state).toBe('ask');
  await start(await status());
  await passes(3);
  expect(readBy).toContain('ollama');
});

test('background work allowed by an earlier version goes on with the models of then, and no others', async () => {
  choose();
  app.mind.configure({ ai: true });
  app.store.setSetting('mind.told', null);
  reopen();
  expect((await status()).ai.state).not.toBe('ask');
  choose('openai', 'gpt-test');
  reopen();
  expect((await status()).ai.state).toBe('ask');
});

test('an end right after the last file was read loses nothing', async () => {
  choose();
  app.mind.configure({ ai: true });
  await connect();
  app.mind.after.before();
  await app.mind.sources.scan(new AbortController().signal, () => {});
  reopen();
  await passes();
  expect([...asked].sort()).toEqual(['brief', 'links']);
});

test('the daily limits hold: it waits, says why, and goes on the next day', async () => {
  choose();
  await connect();
  await call('PUT', '/api/mind/settings', { ai: true, aiDaily: 1 });
  await passes();
  expect(asked).toHaveLength(1);
  expect(await work()).toMatchObject([{ id: 'think', state: 'waiting', why: 'limit' }]);
  expect(made).toEqual([]);
  now += 86_400_000;
  await passes();
  expect(asked).toHaveLength(2);
  expect(made).toEqual([2]);
});

test('the cost limit holds as well', async () => {
  choose();
  cost = 1;
  await connect();
  await call('PUT', '/api/mind/settings', { ai: true, aiDaily: 50, aiDailyUsd: 0.5 });
  await passes();
  expect(asked).toHaveLength(1);
  expect(await work()).toMatchObject([{ state: 'waiting', why: 'limit' }]);
});

test('one import cannot lead to more than a few requests in a row, whatever changes meanwhile', async () => {
  choose();
  await connect();
  await call('PUT', '/api/mind/settings', { ai: true, aiDaily: 50, aiDailyUsd: null });
  let n = 0;
  meanwhile = () => { app.store.createRecords('default-notes', [{ title: `Note ${n += 1}`, body: 'New.' }]); };
  await passes(40);
  expect(asked.length).toBeGreaterThanOrEqual(2);
  expect(asked.length).toBeLessThanOrEqual(FOLLOW);
});

test('one that never left is not given back to the few that may follow', async () => {
  choose();
  await connect();
  await call('PUT', '/api/mind/settings', { ai: true });
  meanwhile = () => { busy = true; };
  await passes(1);
  expect(asked).toHaveLength(1);
  for (let n = 0; n < 3; n += 1) {
    now += 120_000;
    await passes(1);
  }
  expect(asked).toHaveLength(1);
  expect(app.mind.after.left).toBe(FOLLOW - 1);
});

test('a yes that is taken back ends it, also in the middle, and a card closed without a yes leaves nothing behind', async () => {
  choose();
  await connect();
  await call('PUT', '/api/mind/settings', { ai: true });
  meanwhile = () => { app.mind.configure({ ai: false }); };
  await passes();
  expect(asked).toHaveLength(1);
  await call('POST', '/api/mind/import/close');
  expect(app.mind.after.records()).toBeNull();
  expect(await result()).toBeNull();
});

test('a yes without a model says that it waits for one', async () => {
  await connect();
  await call('PUT', '/api/mind/settings', { ai: true });
  await passes();
  expect(asked).toEqual([]);
  expect(await work()).toMatchObject([{ state: 'attention', why: 'needs_model', can: ['stop', 'close'] }]);
  expect(made).toEqual([2]);
  expect(await result()).toMatchObject({ over: false });
  // The yes named no model, so the one chosen now needs its own.
  choose();
  await passes();
  expect(asked).toEqual([]);
  expect((await status()).ai.state).toBe('ask');
});

test('a failed request whose line was put away can still be tried again from the card, but not once it was stopped', async () => {
  choose();
  await connect();
  await start(await status());
  meanwhile = () => { throw new LumenError('provider_auth', 502); };
  await passes(3);
  expect(await work()).toMatchObject([{ id: 'think', state: 'attention', why: 'provider_auth', can: ['retry', 'stop', 'close'] }]);
  await call('POST', '/api/work', { id: 'think', action: 'close' });
  expect(await work()).toEqual([]);
  expect((await status()).ai.lastError).toBe('provider_auth');
  const before = asked.length;
  meanwhile = () => {};
  await call('POST', '/api/work', { id: 'think', action: 'retry' });
  await app.mind.run();
  expect(asked.length).toBeGreaterThan(before);
  expect((await status()).ai.lastError).toBeNull();
  await stop();
  const stopped = asked.length;
  await call('POST', '/api/work', { id: 'think', action: 'retry' });
  await passes(2);
  expect(asked).toHaveLength(stopped);
});
