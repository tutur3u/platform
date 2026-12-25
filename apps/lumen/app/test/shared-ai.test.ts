// AI settings are chosen once and count in every project. Nothing leaves this process: keys, models and answers are invented.
import { Database } from 'bun:sqlite';
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { type AppOptions, openApp, openProject } from '../src/app';
import { openDatabase } from '../src/db/database';
import { readSetting, Store } from '../src/db/store';
import type { MindStatus } from '../src/mind/types';
import { databasePath } from '../src/paths';
import { SecretStore } from '../src/secrets/store';
import { dispatch } from '../src/server/router';
import type { AiScope, MainChoice } from '../src/server/shared-routes';
import { SharedSpending } from '../src/shared/spending';
import type { KeyStatus } from '../src/ui/keys-api';
import type { Directory, LocalProject } from '../src/workspaces/catalog';
import { knowModels } from './fixtures/answer-wire';
import { canaryKey, memoryKeychain, temporaryHome } from './helpers';

let temporary: ReturnType<typeof temporaryHome>;
let keychain: ReturnType<typeof memoryKeychain>;
let app: ReturnType<typeof openApp> | undefined;
let sent: { url: string; key: string | null; model: string }[];
const CLOUD = { 'default.ask.provider': 'openai', 'default.ask.model': 'gpt-test', 'default.generate.provider': 'openai', 'default.generate.model': 'gpt-test' };
const LOCAL = { 'default.ask.provider': 'ollama', 'default.ask.model': 'gemma4:12b' };

/** What a request waits for, and how the service then refuses it. */
let gate: Promise<unknown>;
let status: number;
const answer = async (input: Request | string | URL, init?: RequestInit) => {
  const request = new Request(input, init);
  sent.push({ url: request.url, key: request.headers.get('authorization'), model: (JSON.parse(await request.text()) as { model: string }).model });
  // As with a real service, a request that is cut off ends without an answer.
  await Promise.race([gate, new Promise((_, reject) => request.signal.addEventListener('abort', () => reject(request.signal.reason), { once: true }))]);
  return new Response('{"error":{"message":"no"}}', { status, headers: { 'content-type': 'application/json' } });
};
const options = (): AppOptions => ({ keychain, logsPath: ':memory:', fetch: answer as AppOptions['fetch'], localFetch: (async () => { throw new Error('offline'); }) as AppOptions['localFetch'] });
const open = () => { app = openApp(temporary.home, options()); };
const reopen = () => { app?.close(); open(); };
const call = <T>(project: string | undefined, method: string, path: string, body?: object) => dispatch(app!.routes, new Request(`http://localhost/api/${path}`, {
  method, body: body && JSON.stringify(body), headers: { 'content-type': 'application/json', ...(project && { 'x-lumen-project': project }) },
})) as Promise<T>;
const values = async (project?: string) => (await call<{ values: Record<string, unknown> }>(project, 'GET', 'settings')).values;
const save = (project: string | undefined, settings: object) => call(project, 'PUT', 'settings', { values: settings });
const scope = (project: string, change: object) => call<AiScope>(project, 'PUT', 'ai-scope', change);
const mind = (project?: string) => call<MindStatus>(project, 'GET', 'mind/status');
/** One whole pass of the background work, so that nothing sent in it is missed. */
const pass = async (id: string) => {
  const before = (await mind(id)).lastPass?.at;
  await Bun.sleep(2);
  await call(id, 'POST', 'mind/run');
  for (let i = 0; (await mind(id)).lastPass?.at === before; i += 1) { if (i > 1_000) throw new Error('No pass'); await Bun.sleep(5); }
};
const project = async (name: string) => (await call<LocalProject>(undefined, 'POST', 'workspaces', { name, project: name })).id;
const folder = (id: string) => join(temporary.home, 'projects', id);
/** A project that has fetched the list of models before. It is read from the disk first, so what a request costs there is known when it leaves. */
const listed = async (name: string) => {
  const id = await project(name);
  // Only a project that was open before has such a list. Without its database Lumen would rightly say that one is missing.
  openProject(folder(id), options(), { store: app!.store, secrets: app!.secrets, home: temporary.home }).close();
  knowModels(folder(id), [], [['openai', 'gpt-4.1']]);
  expect((await call<{ models: unknown[] }>(id, 'GET', 'models/catalog')).models).toHaveLength(1);
  return id;
};
const files = (dir: string): string[] => readdirSync(dir).flatMap((name) => { const path = join(dir, name); return statSync(path).isDirectory() ? files(path) : [path]; });
const holds = (dir: string, text: string) => files(dir).filter((path) => readFileSync(path).includes(text));
const meta = (home: string) => { const db = new Database(databasePath(home), { readonly: true }); try { return db.query("SELECT key, value FROM meta WHERE key LIKE 'setting.%' ORDER BY key").all(); } finally { db.close(); } };

beforeEach(() => { temporary = temporaryHome(); keychain = memoryKeychain(); sent = []; gate = Promise.resolve(); status = 400; });
afterEach(() => { app?.close(); app = undefined; temporary.cleanup(); });

/** A data folder as an older Lumen left it: every project with only its own rows. */
function older(rows: Record<string, Record<string, string>>) {
  open();
  const { db } = app!;
  const { id: workspace } = db.query('SELECT id FROM local_workspaces').get() as { id: string };
  const ids: Record<string, string> = {};
  for (const name of Object.keys(rows)) if (name !== 'first') {
    ids[name] = crypto.randomUUID();
    db.query('INSERT INTO local_projects (id, name, workspace_id, created_at) VALUES (?, ?, ?, 1)').run(ids[name]!, name, workspace);
  }
  app!.close(); app = undefined;
  for (const [name, settings] of Object.entries(rows)) {
    const home = name === 'first' ? temporary.home : folder(ids[name]!);
    mkdirSync(home, { recursive: true, mode: 0o700 });
    const made = openDatabase(databasePath(home));
    const store = new Store(made);
    made.run("DELETE FROM meta WHERE key LIKE 'setting.ai.%' OR key = 'setting.mind.told'");
    for (const [key, value] of Object.entries(settings)) store.setSetting(key, value);
    made.close();
  }
  return ids;
}

test('a new project uses the models, key and limits of the others, and holds no key', async () => {
  open();
  const key = canaryKey();
  await call(undefined, 'PUT', 'keys/openai', { value: key });
  await save(undefined, CLOUD);
  await call(undefined, 'PUT', 'mind/settings', { ai: true, aiDailyUsd: 2 });
  await call(undefined, 'PUT', 'insights/budget', { monthly: 25, currency: 'USD' });
  const id = await project('North');
  expect(await values(id)).toMatchObject(CLOUD);
  expect((await mind(id)).settings).toMatchObject({ ai: true, aiDailyUsd: 2 });
  expect(await call(id, 'GET', 'insights/budget')).toMatchObject({ monthly: 25 });
  const keys = await call<KeyStatus>(id, 'GET', 'keys');
  expect(keys.keys.find(({ name }) => name === 'openai')).toMatchObject({ set: true });
  expect(JSON.stringify(keys)).not.toContain(key);
  // One entry, in the keychain, and it belongs to the data folder.
  expect([...keychain.entries.values()]).toEqual([key]);
  expect(JSON.stringify(await call(id, 'GET', 'data/export'))).not.toContain(key);
  await call(id, 'POST', 'backups');
  expect([holds(temporary.home, key), files(folder(id)).filter((path) => /key|secret/i.test(path))]).toEqual([[], []]);
  expect(JSON.stringify(meta(folder(id)))).not.toMatch(/gpt-test/);
});

test('with keys in a file, that file alone holds one, not the project, its export or its backup', async () => {
  open();
  const key = canaryKey();
  await call(undefined, 'PUT', 'key-store', { store: 'file' });
  const id = await project('North');
  await call(id, 'PUT', 'keys/openai', { value: key });
  await call(id, 'POST', 'backups');
  await call(undefined, 'POST', 'backups');
  expect(holds(temporary.home, key).map((path) => path.includes('/projects/') || path.endsWith('.db'))).toEqual([false]);
  expect(JSON.stringify(await call(id, 'GET', 'data/export'))).not.toContain(key);
});

test('a project keeps a value of its own, and goes back to the default with one change', async () => {
  open();
  await save(undefined, CLOUD);
  const [id, other] = [await project('North'), await project('South')];
  expect((await scope(id, { group: 'models', own: true })).groups).toMatchObject({ models: true, background: false });
  await save(id, { 'default.ask.model': 'gpt-own' });
  expect([(await values())['default.ask.model'], (await values(other))['default.ask.model']]).toEqual(['gpt-test', 'gpt-test']);
  // Changed in one project that uses the default, it changes for all of them, but not for the one with its own.
  await save(other, { 'default.ask.model': 'gpt-next' });
  expect([(await values())['default.ask.model'], (await values(id))['default.ask.model']]).toEqual(['gpt-next', 'gpt-own']);
  reopen();
  expect((await values(id))['default.ask.model']).toBe('gpt-own');
  await scope(id, { group: 'models', own: false });
  expect((await values(id))['default.ask.model']).toBe('gpt-next');
});

test('the first project can have its own value too, and the default stays', async () => {
  open();
  await save(undefined, CLOUD);
  const id = await project('North');
  const first = (await call<Directory>(undefined, 'GET', 'workspaces')).root;
  await scope(first, { group: 'models', own: true });
  await save(first, { 'default.ask.model': 'gpt-own' });
  expect([(await values())['default.ask.model'], (await values(id))['default.ask.model']]).toEqual(['gpt-own', 'gpt-test']);
  await scope(first, { group: 'models', own: false });
  expect((await values())['default.ask.model']).toBe('gpt-test');
});

test('a project that stays on this Mac never sends, whatever the default becomes', async () => {
  open();
  await call(undefined, 'PUT', 'keys/openai', { value: canaryKey() });
  await save(undefined, LOCAL);
  await call(undefined, 'PUT', 'mind/settings', { ai: true });
  const id = await project('North');
  await call(id, 'POST', 'collections/default-notes/records', { data: { title: 'Harbour library' } });
  expect(await scope(id, { here: true })).toMatchObject({ here: true });
  await save(undefined, CLOUD);
  await call(undefined, 'PUT', 'local-providers/ollama', { baseURL: 'http://192.168.1.20:11434/v1' });
  expect(await values(id)).toMatchObject({ 'default.ask.provider': 'ollama', 'default.generate.provider': null });
  expect(await call(id, 'GET', 'local-providers/ollama')).toMatchObject({ baseURL: expect.stringContaining('localhost') });
  // Also when a cloud model is chosen in it, or named in the request itself.
  await save(id, CLOUD);
  expect((await values(id))['default.ask.provider']).toBeNull();
  await expect(call(id, 'POST', 'keys/openai/allow')).rejects.toThrow('project_stays_here');
  await expect(call(id, 'POST', 'collections/default-notes/ask', { provider: 'openai', model: 'gpt-test', question: 'What is there?' })).rejects.toThrow('project_stays_here');
  await pass(id);
  expect((await mind(id)).ai.first).toEqual([]);
  expect(sent).toEqual([]);
});

test('no model on another computer reads a new project in the background before its page said so', async () => {
  open();
  const key = canaryKey();
  await call(undefined, 'PUT', 'keys/openai', { value: key });
  await save(undefined, CLOUD);
  await call(undefined, 'PUT', 'mind/settings', { ai: true });
  // Where the person turned it on themselves, nothing new has to be said.
  expect((await mind()).ai.first).toEqual([]);
  const id = await project('North');
  for (let i = 0; i < 6; i += 1) await call(id, 'POST', 'collections/default-notes/records', { data: { title: `Harbour ${i}`, body: 'Kofi pays for the library.' } });
  await pass(id);
  const { ai } = await mind(id);
  expect([ai.state, ai.first.map(({ model }) => model), sent.length]).toEqual(['first', ['gpt-test'], 0]);
  // A line about another model says nothing about this one.
  await expect(call(id, 'POST', 'mind/told', { models: [{ provider: 'openai', model: 'gpt-other', place: 'cloud' }] })).rejects.toThrow('suggest_model_changed');
  await call(id, 'POST', 'mind/told', { models: ai.first.map(({ provider, model, place }) => ({ provider, model, place })) });
  await call(id, 'POST', 'mind/run');
  for (let i = 0; i < 200 && !sent.length; i += 1) await Bun.sleep(10);
  expect(sent[0]).toMatchObject({ model: 'gpt-test', key: `Bearer ${key}` });
  // Another model of the same provider needs nothing new.
  await save(undefined, { 'default.ask.model': 'gpt-next' });
  expect([(await mind(id)).ai.first, (await mind()).ai.first]).toEqual([[], []]);
  // Stopped here, it goes on elsewhere.
  await call(id, 'PUT', 'mind/settings', { ai: false, here: true });
  expect([(await mind(id)).settings.ai, (await mind()).settings.ai]).toEqual([false, true]);
});

test('a yes is for one provider and place: when either changes, in the default or in a project, nothing is read without a new one', async () => {
  open();
  for (const name of ['openai', 'google']) await call(undefined, 'PUT', `keys/${name}`, { value: canaryKey() });
  await save(undefined, CLOUD);
  await call(undefined, 'PUT', 'mind/settings', { ai: true });
  const ids = [await project('North'), await project('South'), await project('East')];
  const shown = async (id?: string) => ({ models: (await mind(id)).ai.first.map(({ provider, model, place }) => ({ provider, model, place })) });
  const now = async () => (await Promise.all([undefined, ...ids].map(mind))).map(({ ai }) => ai.first.length ? ai.needsYes ? 'yes' : 'line' : '');
  for (const id of ids) {
    await call(id, 'POST', 'collections/default-notes/records', { data: { title: 'Harbour', body: 'Kofi pays for the library.' } });
    await call(id, 'POST', 'mind/told', await shown(id));
  }
  expect(await now()).toEqual(['', '', '', '']);
  // A project with a model of its own asks for itself.
  await scope(ids[2]!, { group: 'models', own: true });
  await save(ids[2], { 'default.ask.provider': 'google', 'default.ask.model': 'gemini-test' });
  expect(await now()).toEqual(['', '', '', 'yes']);
  await call(ids[2], 'POST', 'mind/told', { ...await shown(ids[2]), yes: true });
  expect(await now()).toEqual(['', '', '', '']);
  // That was no yes for the default, which asks once for every project that uses it.
  await save(ids[0], { 'default.ask.provider': 'google', 'default.ask.model': 'gemini-test' });
  expect(await now()).toEqual(['yes', 'yes', 'yes', '']);
  expect((await mind(ids[0])).ai.state).toBe('ask');
  await expect(call(ids[0], 'POST', 'mind/told', await shown(ids[0]))).rejects.toThrow('suggest_model_changed');
  await pass(ids[0]!);
  expect(sent).toEqual([]);
  reopen();
  expect(await now()).toEqual(['yes', 'yes', 'yes', '']);
  // Its own model does not take background AI from a project, also not at the next start.
  expect((await mind(ids[2])).settings.ai).toBe(true);
  await call(ids[0], 'POST', 'mind/told', { ...await shown(ids[0]), yes: true });
  // Each project that read with the model before asks for itself.
  expect(await now()).toEqual(['yes', '', 'yes', '']);
  // The new yes took the place of the earlier one, so going back asks again, for the default and in a project.
  for (const id of [ids[0], ids[2]]) await save(id, CLOUD);
  expect(await now()).toEqual(['yes', 'yes', 'yes', 'yes']);
  await pass(ids[0]!);
  await pass(ids[2]!);
  expect(sent).toEqual([]);
  await call(ids[2], 'POST', 'mind/told', { ...await shown(ids[2]), yes: true });
  // Turned off and on again, the yes is for what reads then, and only where it was turned on.
  await save(undefined, { 'default.ask.provider': 'google', 'default.ask.model': 'gemini-test' });
  await call(undefined, 'PUT', 'mind/settings', { ai: false });
  await call(undefined, 'PUT', 'mind/settings', { ai: true });
  await save(undefined, CLOUD);
  expect(await now()).toEqual(['yes', '', '', '']);
  expect((await Promise.all(ids.map(mind))).map(({ settings }) => settings.ai)).toEqual([false, false, false]);
});

test('after an upgrade the first project gives the default, others keep what differs, and a second start changes nothing', async () => {
  const ids = older({
    first: { ...CLOUD, 'mind.ai': 'true' }, same: { ...CLOUD, 'mind.ai': 'true' }, other: LOCAL, none: { 'default.ask.provider': 'off' }, partly: { 'default.ask.provider': 'openai', 'default.ask.model': 'gpt-test' }, new: {},
  });
  open();
  const seen = async () => Object.fromEntries(await Promise.all(Object.entries(ids).map(async ([name, id]) => {
    const { groups } = await call<AiScope>(id, 'GET', 'ai-scope');
    return [name, [groups.models, (await values(id))['default.ask.provider'], (await values(id))['default.generate.provider'], (await mind(id)).settings.ai, (await mind(id)).ai.first.length]];
  })));
  const expected = {
    same: [false, 'openai', 'openai', true, 0], other: [true, 'ollama', null, false, 0], none: [true, 'off', null, false, 0],
    partly: [true, 'openai', null, false, 0], new: [false, 'openai', 'openai', false, 0],
  };
  expect(await seen()).toEqual(expected);
  app!.close(); app = undefined;
  const all = () => [temporary.home, ...Object.values(ids).map(folder)].map(meta);
  const before = all();
  open();
  expect(await seen()).toEqual(expected);
  app!.close(); app = undefined;
  expect(all()).toEqual(before);
});

test('a project from before, opened later, says no yes for the others', async () => {
  const ids = older({ first: { ...CLOUD, 'mind.ai': 'true', 'mind.told': '[]' }, same: { ...CLOUD, 'mind.ai': 'true' }, new: {} });
  open();
  for (const id of [ids.same, undefined, await project('Later')]) expect((await mind(id)).ai.needsYes).toBe(true);
  expect((await mind(ids.new)).ai.state).toBe('off');
});

test('a yes from before there was a default is taken over once', async () => {
  const ids = older({ first: { ...CLOUD, 'mind.ai': 'true', 'mind.told': JSON.stringify([JSON.stringify(['openai', 'cloud', ''])]) }, same: { ...CLOUD, 'mind.ai': 'true' }, new: {} });
  open();
  for (const id of [undefined, ids.same]) expect((await mind(id)).ai.first).toEqual([]);
  expect((await mind(ids.new)).ai.state).toBe('off');
  expect((await mind(await project('Later'))).ai).toMatchObject({ state: 'first', needsYes: false });
  // A later yes that the first project gives for a model of its own does not become one for the default.
  await scope((await call<Directory>(undefined, 'GET', 'workspaces')).root, { group: 'models', own: true });
  await save(undefined, { 'default.ask.provider': 'google', 'default.ask.model': 'gemini-test' });
  await call(undefined, 'PUT', 'mind/settings', { ai: true });
  await save(ids.same, { 'default.ask.provider': 'google', 'default.ask.model': 'gemini-test' });
  reopen();
  expect([(await mind()).ai.needsYes, (await mind(ids.same)).ai.needsYes]).toEqual([false, true]);
});

test('a yes for a server is for its address, and one to questions is for the project it was given in', async () => {
  open();
  await save(undefined, { 'default.ask.provider': 'lmstudio', 'default.ask.model': 'north' });
  app!.store.setSetting('local.lmstudio.baseURL', 'http://192.168.1.20:1234/v1');
  await call(undefined, 'PUT', 'mind/settings', { ai: true });
  await call(undefined, 'PUT', 'mind/settings', { aiQuestions: true });
  const id = await project('North');
  const now = async () => (await Promise.all([undefined, id].map(mind))).map(({ ai, settings }) => [ai.needsYes, settings.aiQuestions]);
  expect(await now()).toEqual([[false, true], [false, false]]);
  app!.store.setSetting('local.lmstudio.baseURL', 'http://192.168.1.21:1234/v1');
  expect(await now()).toEqual([[true, false], [true, false]]);
  // Without the yes to reading there is none to questions either.
  await call(id, 'PUT', 'mind/settings', { aiQuestions: true });
  expect(await now()).toEqual([[true, false], [true, false]]);
});

test('Stop on the page of a project stops that project alone, also after a restart', async () => {
  open();
  await call(undefined, 'PUT', 'keys/openai', { value: canaryKey() });
  await save(undefined, CLOUD);
  await call(undefined, 'PUT', 'mind/settings', { ai: true });
  const id = await project('North');
  await call(id, 'POST', 'work', { id: 'think', action: 'stop' });
  const on = async () => (await Promise.all([undefined, id].map(mind))).map(({ settings }) => settings.ai);
  expect(await on()).toEqual([true, false]);
  reopen();
  expect(await on()).toEqual([true, false]);
});

test('after an upgrade no project moves to the server of another, and none that was off is turned on', async () => {
  const [near, far] = ['http://localhost:11434/v1', 'http://192.168.1.20:11434/v1'];
  const on = { ...LOCAL, 'mind.ai': 'true' };
  const ids = older({ first: { ...on, 'local.ollama.baseURL': far }, home: on, same: { ...on, 'local.ollama.baseURL': far }, off: { ...LOCAL, 'local.ollama.baseURL': far, 'mind.ai': 'false' }, never: { ...LOCAL, 'local.ollama.baseURL': far } });
  open();
  const seen = async (id?: string) => [(await call<{ baseURL: string }>(id, 'GET', 'local-providers/ollama')).baseURL, (await mind(id)).settings.ai, (await mind(id)).ai.first.length];
  expect(await Promise.all([undefined, ids.home, ids.same, ids.off, ids.never].map(seen))).toEqual([[far, true, 0], [near, true, 0], [far, true, 0], [far, false, 0], [far, false, 0]]);
  // Another address, given in one project, asks in every other that uses it, and leaves the one with its own alone.
  await call(ids.same, 'PUT', 'local-providers/ollama', { baseURL: 'http://192.168.1.66:11434/v1' });
  const asks = async () => (await Promise.all([undefined, ids.home, ids.same].map(mind))).map(({ ai }) => ai.needsYes);
  expect(await asks()).toEqual([true, false, true]);
  await call(ids.same, 'PUT', 'mind/settings', { ai: true });
  expect(await asks()).toEqual([true, false, false]);
  reopen();
  expect(await asks()).toEqual([true, false, false]);
});

test('a project that stayed on this Mac asks before it goes back to a model elsewhere', async () => {
  open();
  await call(undefined, 'PUT', 'keys/openai', { value: canaryKey() });
  await save(undefined, CLOUD);
  await call(undefined, 'PUT', 'mind/settings', { ai: true });
  const id = await project('North');
  await call(id, 'POST', 'mind/told', { models: (await mind(id)).ai.first.map(({ provider, model, place }) => ({ provider, model, place })) });
  await scope(id, { here: true });
  await scope(id, { here: false });
  await scope(id, { group: 'models', own: false });
  expect((await mind(id)).ai).toMatchObject({ state: 'ask', needsYes: true });
});

test('an older Lumen finds its settings in the new folder, and no cloud model that was given up since', async () => {
  const ids = older({ first: { ...CLOUD, 'mind.ai': 'true' }, same: { ...CLOUD, 'mind.ai': 'true' } });
  // An older Lumen reads the rows by their usual names, as a store without shared settings does.
  const old = (home: string, key: string) => { const db = new Database(databasePath(home), { readonly: true }); try { return readSetting(db, key); } finally { db.close(); } };
  open();
  await values(ids.same);
  expect([temporary.home, folder(ids.same!)].map((home) => old(home, 'default.ask.provider'))).toEqual(['openai', 'openai']);
  await save(ids.same, { 'default.ask.provider': 'off', 'default.ask.model': null });
  await call(undefined, 'PUT', 'mind/settings', { ai: false });
  expect([temporary.home, folder(ids.same!)].map((home) => [old(home, 'default.ask.provider'), old(home, 'mind.ai')])).toEqual([['off', 'false'], [null, null]]);
});

test('when only other projects have a model, nothing is guessed until the person chose one', async () => {
  const ids = older({ first: {}, north: { ...CLOUD, 'mind.aiDailyUsd': '5' }, south: LOCAL });
  const key = canaryKey();
  await new SecretStore(folder(ids.north!), keychain).set('openai', key);
  open();
  const fresh = await project('Fresh');
  expect((await values(fresh))['default.ask.provider']).toBeNull();
  expect((await call<MainChoice>(undefined, 'GET', 'ai-main')).choices.map(({ name }) => name)).toEqual(['north', 'south']);
  await call(undefined, 'POST', 'ai-main', { project: ids.north });
  expect([await values(fresh), await values()]).toMatchObject([CLOUD, CLOUD]);
  expect((await values(ids.south))['default.ask.provider']).toBe('ollama');
  expect((await call<KeyStatus>(fresh, 'GET', 'keys')).keys.find(({ name }) => name === 'openai')?.set).toBe(true);
  expect((await call<MainChoice>(undefined, 'GET', 'ai-main')).choices).toEqual([]);
  await expect(call(undefined, 'POST', 'ai-main', { project: ids.south })).rejects.toThrow('ai_main_settled');
  expect(holds(temporary.home, key)).toEqual([]);
});

test('a key of a project stays its own, and removing it does not go on with the one for all', async () => {
  const ids = older({ first: CLOUD, north: CLOUD });
  const [own, all] = [canaryKey(), canaryKey()];
  await new SecretStore(folder(ids.north!), keychain).set('openai', own);
  open();
  await call(undefined, 'PUT', 'keys/openai', { value: all });
  expect((await call<AiScope>(ids.north, 'GET', 'ai-scope')).keys).toMatchObject({ openai: true, anthropic: false });
  const isSet = async () => (await call<KeyStatus>(ids.north, 'GET', 'keys')).keys.find(({ name }) => name === 'openai')?.set;
  expect(await isSet()).toBe(true);
  await call(ids.north, 'DELETE', 'keys/openai');
  expect([await isSet(), [...keychain.entries.values()]]).toEqual([false, [all]]);
  await scope(ids.north!, { key: 'openai', own: false });
  expect(await isSet()).toBe(true);
});

test('the key a default was copied from stays for an older Lumen, and goes with the one for all as long as both are the same', async () => {
  const removed = async (change?: string) => {
    const ids = older({ first: {}, north: CLOUD, south: LOCAL });
    const key = canaryKey();
    await new SecretStore(folder(ids.north!), keychain).set('openai', key);
    open();
    await call(undefined, 'POST', 'ai-main', { project: ids.north });
    // The copy stays, unused: the project goes on with the key for all.
    expect([...keychain.entries.values()].filter((value) => value === key)).toHaveLength(2);
    expect(await call<AiScope>(ids.north, 'GET', 'ai-scope')).toMatchObject({ keys: { openai: false }, older: ['openai'] });
    if (change) await call(undefined, 'PUT', 'keys/openai', { value: change });
    expect([...keychain.entries.values()].filter((value) => value === key)).toHaveLength(change ? 1 : 2);
    const answer = await call<{ copy?: object }>(ids.south, 'DELETE', 'keys/openai');
    return { ids, key, copy: answer.copy };
  };
  const same = await removed();
  expect(same.copy).toEqual({ project: 'north', state: 'removed' });
  expect([...keychain.entries.values()]).toEqual([]);
  expect((await call<AiScope>(same.ids.north, 'GET', 'ai-scope')).older).toEqual([]);
  app!.close(); app = undefined;
  temporary.cleanup(); temporary = temporaryHome(); keychain = memoryKeychain();
  const other = await removed(canaryKey());
  expect(other.copy).toEqual({ project: 'north', state: 'kept' });
  expect([...keychain.entries.values()]).toEqual([other.key]);
  // It is not used in place of the one that was removed, and one press removes it.
  expect((await call<KeyStatus>(other.ids.north, 'GET', 'keys')).keys.find(({ name }) => name === 'openai')?.set).toBe(false);
  await call(other.ids.north, 'DELETE', 'keys/openai/older');
  expect([[...keychain.entries.values()], (await call<AiScope>(other.ids.north, 'GET', 'ai-scope')).older]).toEqual([[], []]);
  await expect(call(other.ids.north, 'DELETE', 'keys/openai/older')).rejects.toThrow('key_not_set');
  expect(JSON.stringify([meta(temporary.home), meta(folder(other.ids.north!))])).not.toContain(other.key);
});

test('the limit for all projects holds what a request can cost before it goes out, and gives back the rest', () => {
  const db = openDatabase(databasePath(temporary.home));
  let day = '2026-12-23';
  const project = () => new SharedSpending(db, () => day);
  const [north, south] = [project(), project()];
  try {
    // Nobody chose one yet. A higher one in a project does not raise it, a lower one counts, and only once.
    north.begin([20, 5]);
    expect(north.limit()).toBe(3);
    north.begin([20, 0.5]);
    south.begin([0.1]);
    expect(north.limit()).toBe(0.5);
    north.setLimit(1);
    const first = north.hold(0.6);
    expect(() => south.hold(0.6)).toThrow('generation_busy');
    first(0.1);
    first(0.1);
    expect(south.spent()).toEqual({ usd: 0.1, unpriced: 0 });
    const second = south.hold(0.6);
    // Nobody can say what it cost, so all of it stays counted. One that was never sent leaves nothing.
    second(null);
    south.hold(0.3)(0);
    expect(north.spent()).toEqual({ usd: 0.7, unpriced: 0 });
    north.hold(0.3);
    expect([north.spent().usd, north.allows(0)]).toEqual([1, false]);
    // One still under way at midnight takes nothing from the new day.
    north.setLimit(5);
    const late = north.hold(1);
    day = '2026-12-24';
    late(0.2);
    expect(south.spent()).toEqual({ usd: 0, unpriced: 0 });
    south.hold(null)(null);
    expect(north.spent()).toEqual({ usd: 0, unpriced: 1 });
    // A clock that goes back finds what that day had, and the other day is not lost either.
    day = '2026-12-23';
    expect(north.spent()).toEqual({ usd: 2, unpriced: 0 });
    north.hold(0.5);
    day = '2026-12-24';
    expect(north.spent()).toEqual({ usd: 0, unpriced: 1 });
    db.run("UPDATE meta SET value = 'much' WHERE key = 'setting.ai.everywhere.dailyUsd'");
    expect(north.limit()).toBe(3);
  } finally { db.close(); }
});

test('two projects at work at the same moment do not pass the limit for all together', async () => {
  open();
  await call(undefined, 'PUT', 'keys/openai', { value: canaryKey() });
  await save(undefined, { 'default.ask.provider': 'openai', 'default.ask.model': 'gpt-4.1' });
  await call(undefined, 'PUT', 'mind/settings', { ai: true, aiDailyUsd: null, everywhereUsd: null });
  const ready = async (name: string) => {
    const id = await listed(name);
    await call(id, 'POST', 'collections/default-notes/records', { data: { title: 'Harbour', body: 'Kofi pays for the library.' } });
    await call(id, 'POST', 'mind/told', { models: (await mind(id)).ai.first.map(({ provider, model, place }) => ({ provider, model, place })) });
    return id;
  };
  const [measured, ...both] = [await ready('One'), await ready('Two'), await ready('Six')];
  // The service failed, so the most it can have cost stays counted.
  status = 500;
  await pass(measured!);
  const { usd } = (await mind(measured)).ai.everywhere;
  expect([sent.length, usd > 0]).toEqual([1, true]);
  // Room for one and a half more.
  await call(undefined, 'PUT', 'mind/settings', { everywhereUsd: Math.ceil(usd * 2.5 * 1e4) / 1e4 });
  let release = () => {};
  gate = new Promise<void>((resolve) => { release = resolve; });
  status = 401;
  await Promise.all(both.map((id) => call(id, 'POST', 'mind/run')));
  const waiting = async () => (await Promise.all(both.map(mind))).filter(({ ai }) => ai.costReached);
  for (let i = 0; i < 1_000 && !(sent.length > 1 && (await waiting()).length); i += 1) await Bun.sleep(5);
  expect([sent.length, (await waiting()).length]).toEqual([2, 1]);
  const [stopped] = await waiting();
  expect(stopped!.ai).toMatchObject({ state: 'waiting', everywhere: { reached: true } });
  expect(stopped!.ai.everywhere.usd + stopped!.ai.everywhere.needs).toBeGreaterThan(stopped!.settings.everywhereUsd!);
  expect(stopped!.ai.everywhere.usd).toBeLessThanOrEqual(stopped!.settings.everywhereUsd!);
  // A refused request costs nothing, so there is room for the other one again.
  release();
  for (let i = 0; i < 1_000 && (await mind(measured)).ai.everywhere.usd > usd; i += 1) await Bun.sleep(5);
  expect([(await mind(measured)).ai.everywhere.usd, (await waiting()).length]).toEqual([usd, 0]);
  // It is known after a restart too, in every project.
  reopen();
  expect((await Promise.all([undefined, ...both].map(mind))).map(({ ai }) => ai.everywhere.usd)).toEqual([usd, usd, usd]);
});

test('without a known price the limit for all projects counts requests', () => {
  const db = openDatabase(databasePath(temporary.home));
  const all = new SharedSpending(db, () => '2026-12-24');
  try {
    expect(all.requests()).toBe(30);
    all.setRequests(2);
    // Cut off after it was sent, never sent, and still under way.
    all.hold(null)(null);
    all.hold(null)(0);
    all.hold(null);
    expect(() => all.hold(null)).toThrow('generation_busy');
    expect([all.spent(), all.allows(0.5)]).toEqual([{ usd: 0, unpriced: 2 }, true]);
    // The amount stops these models too, and without any limit nothing does.
    all.setRequests(100);
    all.setLimit(1);
    all.hold(1);
    expect(all.allows(null)).toBe(false);
    all.setLimit(null);
    expect(all.allows(null)).toBe(true);
  } finally { db.close(); }
});

const CUT = {
  'taken back and given again': async ([id]: string[]) => {
    await call(id, 'PUT', 'mind/settings', { ai: false, here: true });
    for (let i = 0; (await mind(id)).phase !== 'idle'; i += 1) { if (i > 1_000) throw new Error('No end'); await Bun.sleep(5); }
    await call(id, 'PUT', 'mind/settings', { ai: true });
  },
  // The list of prices is read from the disk again, and what a request costs is known only after that.
  'closed and reopened': async (ids: string[]) => { reopen(); for (const id of ids) await call(id, 'GET', 'models/catalog'); },
};
for (const [how, cut] of Object.entries(CUT)) for (const [price, model] of [['a', 'gpt-4.1'], ['no', 'gpt-test']] as const) test(`a request that was sent and cut off stays in the limit for all projects: ${how}, with ${price} known price`, async () => {
  open();
  await call(undefined, 'PUT', 'keys/openai', { value: canaryKey() });
  await save(undefined, { 'default.ask.provider': 'openai', 'default.ask.model': model });
  await call(undefined, 'PUT', 'mind/settings', { ai: true, aiDaily: 100, aiDailyUsd: null, everywhereUsd: 1_000 });
  const ids: string[] = [];
  for (const name of ['North', 'South']) {
    const id = await listed(name);
    await call(id, 'POST', 'collections/default-notes/records', { data: { title: 'Harbour', body: 'Kofi pays for the library.' } });
    await call(id, 'POST', 'mind/told', { models: (await mind(id)).ai.first.map(({ provider, model, place }) => ({ provider, model, place })) });
    ids.push(id);
  }
  gate = new Promise(() => {});
  await call(ids[0], 'POST', 'mind/run');
  for (let i = 0; !sent.length; i += 1) { if (i > 1_000) throw new Error('Nothing sent'); await Bun.sleep(5); }
  const { usd, unpriced } = (await mind(ids[1])).ai.everywhere;
  expect([usd > 0, unpriced]).toEqual(price === 'a' ? [true, 0] : [false, 1]);
  // Room for this one and half of another.
  await call(undefined, 'PUT', 'mind/settings', price === 'a' ? { everywhereUsd: Math.ceil(usd * 1.5 * 1e4) / 1e4 } : { everywhereUnpriced: 1 });
  for (let i = 0; i < 3; i += 1) {
    await cut(ids);
    await pass(ids[0]!);
    await pass(ids[1]!);
  }
  expect(sent).toHaveLength(1);
  const { ai } = await mind(ids[1]);
  expect(ai).toMatchObject({ state: 'waiting', costReached: true, everywhere: { usd, unpriced, reached: true, byNumber: price === 'no' } });
  // The one that was cut off counts in its project too, and one this limit held back counts nowhere.
  expect([(await mind(ids[0])).ai.usedToday, ai.usedToday, ai.spent]).toEqual([1, 0, 0]);
});

test.each([
  ['found no connection goes back', 'gpt-4.1', 'ConnectionRefused', false], ['found no connection goes back, without a known price too,', 'gpt-test', 'ConnectionRefused', false],
  ['lost its connection stays', 'gpt-4.1', 'ECONNRESET', true], ['lost its connection stays, without a known price too,', 'gpt-test', 'ECONNRESET', true],
])('what is set aside for a request that %s in the limit for all projects', async (_, model, code, stays) => {
  open();
  await call(undefined, 'PUT', 'keys/openai', { value: canaryKey() });
  await save(undefined, { 'default.ask.provider': 'openai', 'default.ask.model': model });
  await call(undefined, 'PUT', 'mind/settings', { ai: true, aiDailyUsd: null, everywhereUsd: 1_000 });
  const id = await listed('North');
  await call(id, 'POST', 'collections/default-notes/records', { data: { title: 'Harbour', body: 'Kofi pays for the library.' } });
  await call(id, 'POST', 'mind/told', { models: (await mind(id)).ai.first.map(({ provider, model, place }) => ({ provider, model, place })) });
  gate = Promise.reject(Object.assign(new Error('No'), { code }));
  gate.catch(() => {});
  await pass(id);
  expect(sent).toHaveLength(1);
  const { usd, unpriced } = (await mind()).ai.everywhere;
  expect([usd > 0, unpriced > 0]).toEqual([stays && model === 'gpt-4.1', stays && model === 'gpt-test']);
});
