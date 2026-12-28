// The default for every project: how it begins, what never follows it, and that no single project can take it along. Everything is invented.
import { Database } from 'bun:sqlite';
import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { type AppOptions, openApp } from '../src/app';
import { projectFiles } from '../src/desktop-service';
import { listBackups } from '../src/db/upgrade-backup';
import { MIGRATIONS, openDatabase } from '../src/db/database';
import { Store } from '../src/db/store';
import { termsOf } from '../src/mind/readers';
import type { MindStatus } from '../src/mind/types';
import { databasePath } from '../src/paths';
import { SecretStore } from '../src/secrets/store';
import { dispatch } from '../src/server/router';
import type { AiScope, MainChoice } from '../src/server/shared-routes';
import { SharedSettings } from '../src/shared/settings';
import type { Directory, LocalProject } from '../src/workspaces/catalog';
import { canaryKey, memoryKeychain, temporaryHome } from './helpers';

let temporary: ReturnType<typeof temporaryHome>;
let keychain: ReturnType<typeof memoryKeychain>;
let app: ReturnType<typeof openApp> | undefined;
let sent: string[];
const CLOUD = { 'default.ask.provider': 'openai', 'default.ask.model': 'gpt-test', 'default.generate.provider': 'openai', 'default.generate.model': 'gpt-test' };
const LOCAL = { 'default.ask.provider': 'ollama', 'default.ask.model': 'gemma4:12b' };
const ON = { ...CLOUD, 'mind.ai': 'true' };

const answer = async (input: Request | string | URL, init?: RequestInit) => {
  sent.push(await new Request(input, init).text());
  return new Response('{"error":{"message":"no"}}', { status: 400, headers: { 'content-type': 'application/json' } });
};
const open = () => { app = openApp(temporary.home, { keychain, logsPath: ':memory:', fetch: answer as AppOptions['fetch'], localFetch: (async () => { throw new Error('offline'); }) as AppOptions['localFetch'] }); };
const shut = () => { app?.close(); app = undefined; };
const call = <T>(project: string | undefined, method: string, path: string, body?: object) => dispatch(app!.routes, new Request(`http://localhost/api/${path}`, {
  method, body: body && JSON.stringify(body), headers: { 'content-type': 'application/json', ...(project && { 'x-lumen-project': project }) },
})) as Promise<T>;
const model = async (project?: string) => (await call<{ values: Record<string, unknown> }>(project, 'GET', 'settings')).values['default.ask.model'];
const save = (project: string | undefined, settings: object) => call(project, 'PUT', 'settings', { values: settings });
const scope = (project: string, change: object) => call<AiScope>(project, 'PUT', 'ai-scope', change);
const mind = (project?: string) => call<MindStatus>(project, 'GET', 'mind/status');
const set = (project: string | undefined, settings: object) => call(project, 'PUT', 'mind/settings', settings);
const off = async () => (await call<MainChoice>(undefined, 'GET', 'ai-off')).choices.map(({ name }) => name).sort();
const project = async (name: string) => (await call<LocalProject>(undefined, 'POST', 'workspaces', { name, project: name })).id;
const folder = (id: string) => join(temporary.home, 'projects', id);
const pass = async (id: string) => {
  const before = (await mind(id)).lastPass?.at;
  await Bun.sleep(2);
  await call(id, 'POST', 'mind/run');
  for (let i = 0; (await mind(id)).lastPass?.at === before; i += 1) { if (i > 1_000) throw new Error('No pass'); await Bun.sleep(5); }
};
const meta = (home: string) => { const db = new Database(databasePath(home), { readonly: true }); try { return db.query("SELECT key, value FROM meta WHERE key LIKE 'setting.%' ORDER BY key").all(); } finally { db.close(); } };

beforeEach(() => { temporary = temporaryHome(); keychain = memoryKeychain(); sent = []; });
afterEach(() => { shut(); temporary.cleanup(); });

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
  shut();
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

test('an upgrade raises no limit, and nobody takes over that there is none', async () => {
  const rows = { first: { ...ON, 'mind.aiDailyUsd': 'none', 'mind.aiDaily': '100' }, usual: ON, high: { ...ON, 'mind.aiDailyUsd': '20' } };
  const limits = async (id?: string) => { const { settings } = await mind(id); return [settings.aiDailyUsd, settings.aiDaily, settings.everywhereUsd]; };
  const ids = older(rows);
  open();
  expect(await Promise.all([undefined, ids.usual, ids.high].map(limits))).toEqual([[null, 100, 3], [1, 10, 3], [20, 10, 3]]);
  expect((await limits(await project('Later')))[0]).toBe(1);
  // Only by hand is there none.
  await set(undefined, { everywhereUsd: null });
  shut(); open();
  expect((await limits(ids.usual))[2]).toBeNull();
});

test('a lower limit that somebody chose in one project holds for all together', async () => {
  const ids = older({ first: { ...ON, 'mind.aiDailyUsd': '5' }, low: { ...ON, 'mind.aiDailyUsd': '0.5' } });
  open();
  expect([(await mind()).settings, (await mind(ids.low)).settings]).toMatchObject([{ aiDailyUsd: 5, everywhereUsd: 0.5 }, { aiDailyUsd: 0.5, everywhereUsd: 0.5 }]);
});

test('background AI goes on only where somebody turned it on, one project at a time', async () => {
  const ids = older({ first: { ...CLOUD, 'mind.ai': 'false' }, no: { ...CLOUD, 'mind.ai': 'false' }, never: CLOUD, empty: {} });
  open();
  await call(undefined, 'PUT', 'keys/openai', { value: canaryKey() });
  const before = await project('Before');
  await set(undefined, { ai: true });
  // Made while it was off and never opened, it was there before too.
  expect(await off()).toEqual(['Before', 'empty', 'never', 'no']);
  const later = await project('Later');
  expect(await off()).toEqual(['Before', 'empty', 'never', 'no']);
  expect((await mind(later)).ai).toMatchObject({ state: 'first', needsYes: false });
  for (const id of [before, ids.no!, ids.never!, ids.empty!]) {
    expect((await mind(id)).ai).toMatchObject({ state: 'off', first: [] });
    await call(id, 'POST', 'collections/default-notes/records', { data: { title: 'Harbour', body: 'Kofi pays for the library.' } });
    // A line that nobody could see allows nothing.
    await call(id, 'POST', 'mind/told', { models: [{ provider: 'openai', model: 'gpt-test', place: 'cloud' }] });
    await pass(id);
  }
  expect(sent).toEqual([]);
  // Its own switch, with what was shown beside it.
  const { ai, settings } = await mind(ids.never);
  const seen = termsOf(ai.models, settings);
  await expect(set(ids.never, { ai: true, seen: { ...seen, aiDaily: 99 } })).rejects.toThrow('mind_terms_changed');
  expect((await mind(ids.never)).settings.ai).toBe(false);
  await set(ids.never, { ai: true, seen });
  expect(await off()).toEqual(['Before', 'empty', 'no']);
  expect((await mind(ids.never)).ai.first).toEqual([]);
  await pass(ids.never!);
  expect(sent.length).toBeGreaterThan(0);
  // Off counts everywhere. On again, it is on in that one alone, also after a restart.
  await set(later, { ai: false });
  expect(await off()).toEqual(['Before', 'General', 'Later', 'empty', 'never', 'no']);
  await set(later, { ai: true });
  shut(); open();
  expect(await off()).toEqual(['Before', 'General', 'empty', 'never', 'no']);
  expect((await Promise.all([undefined, later, ids.never].map(mind))).map(({ settings: { ai: on } }) => on)).toEqual([false, true, false]);
});

test('the default stays when the first project is deleted, comes back and chooses for itself', async () => {
  open();
  await save(undefined, CLOUD);
  const { root } = await call<Directory>(undefined, 'GET', 'workspaces');
  const id = await project('North');
  const gone = () => call(id, 'POST', `workspaces/${root}/delete`, { name: 'General' });
  const back = () => call(id, 'POST', `deleted-projects/${root}/restore`, {});
  await gone();
  await save(id, { 'default.ask.model': 'gpt-next' });
  await back();
  expect([await model(root), await model(id)]).toEqual(['gpt-next', 'gpt-next']);
  await scope(root, { group: 'models', own: true });
  await save(root, { 'default.ask.model': 'gpt-first' });
  expect([await model(root), await model(id)]).toEqual(['gpt-first', 'gpt-next']);
  await gone();
  await back();
  shut(); open();
  expect([await model(root), await model(id)]).toEqual(['gpt-first', 'gpt-next']);
  await scope(root, { group: 'models', own: false });
  await save(root, { 'default.ask.model': 'gpt-last' });
  expect([await model(root), await model(id)]).toEqual(['gpt-last', 'gpt-last']);
});

test('another project as the default leaves the first one as it was, and one Undo takes everything back', async () => {
  const ids = older({ first: { 'mind.ai': 'false', 'mind.aiDailyUsd': '0.5', 'budget.monthly': '10' }, north: { ...ON, 'mind.aiDailyUsd': 'none', 'budget.monthly': '500' }, south: LOCAL });
  const key = canaryKey();
  await new SecretStore(folder(ids.north!), keychain).set('openai', key);
  open();
  const seen = async (id?: string) => { const { settings } = await mind(id); return [await model(id), settings.ai, settings.aiDailyUsd, (await call<{ monthly: number | null }>(id, 'GET', 'insights/budget')).monthly]; };
  const all = () => Promise.all([ids.north, ids.south].map(seen));
  const before = await all();
  const kept = [temporary.home, ...Object.values(ids).map(folder)].map(meta);
  const choices = await call<MainChoice>(undefined, 'GET', 'ai-main');
  const copies = () => [...keychain.entries.values()].filter((value) => value === key).length;
  // A read with "get" is a use of the key by the person, and neither the choice nor Undo is one.
  const uses = spyOn(SecretStore.prototype, 'get');
  await call(undefined, 'POST', 'ai-main', { project: ids.north });
  expect([uses.mock.calls.length, app!.secrets.accessOf('openai')]).toEqual([0, 'unread']);
  expect((await seen()).slice(1)).toEqual([false, 0.5, 10]);
  expect([await all(), (await mind()).settings.everywhereUsd, copies()]).toEqual([before, 0.5, 2]);
  const later = await project('Later');
  expect(await seen(later)).toEqual(['gpt-test', true, 1, 500]);
  await call(undefined, 'POST', 'ai-main', { undo: true });
  expect(uses).not.toHaveBeenCalled();
  uses.mockRestore();
  expect([await all(), await call<MainChoice>(undefined, 'GET', 'ai-main'), copies()]).toEqual([before, choices, 1]);
  expect([await model(), (await mind()).settings.everywhereUsd, await model(later)]).toEqual([null, 3, null]);
  const settings = (rows: unknown[]) => (rows as { key: string }[]).filter(({ key: name }) => /^setting\.(?:default|budget|mind\.ai)/.test(name));
  expect([temporary.home, ...Object.values(ids).map(folder)].map(meta).map(settings)).toEqual(kept.map(settings));
  // Once something was changed since, there is no way back, and nothing is lost.
  await call(undefined, 'POST', 'ai-main', { project: ids.north });
  await save(later, { 'default.ask.model': 'gpt-next' });
  await expect(call(undefined, 'POST', 'ai-main', { undo: true })).rejects.toThrow('ai_main_changed');
  expect([await model(later), copies()]).toEqual(['gpt-next', 2]);
});

const diary = async (id: string) => {
  await call(id, 'POST', 'collections/default-notes/records', { data: { title: 'Diary', body: 'The diary names the harbour.' } });
  await call(id, 'POST', 'collections/default-notes/ask', { provider: 'openai', model: 'gpt-test', question: 'What does the diary name?' }).catch(() => {});
  await pass(id);
};
const undo = () => call(undefined, 'POST', 'ai-main', { undo: true });

test.each(['true', 'false', undefined])('a project set to stay on this Mac stays there after an Undo, background AI %s', async (ai) => {
  const ids = older({ first: {}, north: { ...CLOUD, 'mind.told': JSON.stringify([JSON.stringify(['openai', 'cloud', ''])]), ...(ai && { 'mind.ai': ai }) }, south: LOCAL });
  await new SecretStore(folder(ids.north!), keychain).set('openai', canaryKey());
  open();
  await model(ids.north);
  await call(undefined, 'POST', 'ai-main', { project: ids.north });
  await scope(ids.north!, { here: true });
  const keys = keychain.entries.size;
  await expect(undo()).rejects.toThrow('ai_main_project_changed');
  expect([(await call<AiScope>(ids.north, 'GET', 'ai-scope')).here, await model(ids.north), keychain.entries.size]).toEqual([true, null, keys]);
  await diary(ids.north!);
  expect(sent).toEqual([]);
});

test('background AI stopped in the chosen project stays off after an Undo, and the answer says why', async () => {
  const ids = older({ first: {}, north: ON, south: LOCAL });
  open();
  await call(undefined, 'PUT', 'keys/openai', { value: canaryKey() });
  await call(undefined, 'POST', 'ai-main', { project: ids.north });
  await set(ids.north, { ai: false, here: true });
  await expect(undo()).rejects.toThrow('ai_main_project_changed');
  // Asked again, it does not go through either.
  await expect(undo()).rejects.toThrow('ai_main_changed');
  expect((await mind(ids.north)).settings.ai).toBe(false);
  expect((await call<MainChoice>(undefined, 'GET', 'ai-main')).choices).toEqual([]);
  await call(ids.north, 'POST', 'collections/default-notes/records', { data: { title: 'Diary' } });
  await pass(ids.north!);
  expect(sent).toEqual([]);
});

test('opening the chosen project is no change, so an Undo still works, and no yes is left behind', async () => {
  const ids = older({ first: {}, north: ON, south: LOCAL });
  open();
  const before = meta(temporary.home);
  await call(undefined, 'POST', 'ai-main', { project: ids.north });
  await mind(ids.north);
  await undo();
  expect(meta(temporary.home)).toEqual(before);
  expect(await model(ids.north)).toBe('gpt-test');
});

test('an Undo leaves what another project was given since', async () => {
  const ids = older({ first: {}, north: ON, south: LOCAL, west: {}, east: ON });
  open();
  await call(undefined, 'PUT', 'keys/openai', { value: canaryKey() });
  await call(undefined, 'POST', 'ai-main', { project: ids.north });
  await scope(ids.west!, { here: true });
  await set(ids.east, { ai: false, here: true });
  await undo();
  expect((await call<MainChoice>(undefined, 'GET', 'ai-main')).choices).toHaveLength(3);
  expect([(await call<AiScope>(ids.west, 'GET', 'ai-scope')).here, await model(ids.west), (await mind(ids.east)).settings.ai]).toEqual([true, null, false]);
  for (const id of [ids.west!, ids.east!]) { await call(id, 'POST', 'collections/default-notes/records', { data: { title: 'Diary' } }); await pass(id); }
  expect(sent).toEqual([]);
});

test('Lumen ended while the default was chosen: every project still has its own, and the question comes again', async () => {
  const ids = older({ first: {}, north: CLOUD, south: LOCAL });
  open(); shut();
  const [db, first] = [openDatabase(databasePath(folder(ids.north!))), openDatabase(databasePath(temporary.home))];
  const shared = new SharedSettings(db, first, new SharedSettings(first));
  const real = first.transaction.bind(first);
  (first as unknown as { transaction: unknown }).transaction = (run: () => unknown) => () => { try { real(() => { run(); throw new Error('ended'); })(); } catch { /* It ended here. */ } };
  shared.becomeDefault();
  db.close(); first.close();
  open();
  expect((await call<MainChoice>(undefined, 'GET', 'ai-main')).choices.map(({ name }) => name).sort()).toEqual(['north', 'south']);
  await call(undefined, 'POST', 'ai-main', { project: ids.south });
  expect(await Promise.all([ids.north, ids.south].map(model))).toEqual(['gpt-test', 'gemma4:12b']);
});

test('a project whose model from an older Lumen is left out asks for another one, and does not go on with the default', async () => {
  const ids = older({ first: CLOUD, north: CLOUD });
  open();
  expect(await model(ids.north)).toBe('gpt-test');
  shut();
  const db = openDatabase(databasePath(folder(ids.north!)));
  db.run("DELETE FROM meta WHERE key LIKE 'setting.default.%'");
  for (const [key, value] of [['provider', 'ollama'], ['model', 'loyal-puli:12b']] as const) new Store(db).setSetting(`default.ask.${key}`, value);
  db.close();
  open();
  expect([await model(ids.north), (await call<AiScope>(ids.north, 'GET', 'ai-scope')).groups.models, await model()]).toEqual([null, true, 'gpt-test']);
});

test('a page names the address of a server in the network, and one that saw another address allows nothing', async () => {
  open();
  await call(undefined, 'PUT', 'local-providers/ollama', { baseURL: 'http://192.168.1.20:11434/v1' });
  await save(undefined, LOCAL);
  await set(undefined, { ai: true });
  const id = await project('North');
  const shown = async () => ({ models: (await mind(id)).ai.first.map(({ provider, model: name, place, address }) => ({ provider, model: name, place, address })) });
  const old = await shown();
  expect(old.models).toEqual([{ provider: 'ollama', model: 'gemma4:12b', place: 'network', address: 'http://192.168.1.20:11434/v1' }]);
  const { ai, settings } = await mind();
  await call(undefined, 'PUT', 'local-providers/ollama', { baseURL: 'http://192.168.1.66:11434/v1' });
  await expect(call(id, 'POST', 'mind/told', { ...old, yes: true })).rejects.toThrow('suggest_model_changed');
  await expect(set(undefined, { ai: true, seen: termsOf(ai.models, settings) })).rejects.toThrow('mind_terms_changed');
  expect((await mind(id)).ai.needsYes).toBe(true);
  await call(id, 'POST', 'mind/told', { ...await shown(), yes: true });
  expect((await mind(id)).ai.first).toEqual([]);
});

test('a search model on the internet stays in the project it was saved in, whichever way that is', async () => {
  open();
  const id = await project('North');
  const before = await scope(id, { group: 'models', own: false });
  app!.store.setSetting('embeddings.provider', 'google');
  app!.store.setSetting('embeddings.model', 'gemini-embedding-2');
  expect(app!.store.getSetting('embeddings.provider')).toBe('google');
  expect(await call<AiScope>(id, 'GET', 'ai-scope')).toEqual(before);
  expect(JSON.stringify([(await call<{ values: object }>(id, 'GET', 'settings')).values, (await call<{ values: object }>(await project('Later'), 'GET', 'settings')).values])).not.toContain('gemini-embedding');
});

for (const desktop of [false, true]) for (const version of [22, 24]) {
  test(`default project checks format ${version} before sharing settings and keys, service=${desktop}`, async () => {
    const ids = older({ first: {}, north: CLOUD, south: LOCAL });
    const child = folder(ids.north!);
    const path = databasePath(child);
    for (const suffix of ['', '-wal', '-shm']) rmSync(path + suffix, { force: true });
    const db = new Database(path, { create: true });
    try {
      for (const sql of MIGRATIONS.slice(0, version)) db.exec(sql);
      db.run(`PRAGMA user_version = ${version}`);
      for (const [name, value] of Object.entries(CLOUD)) {
        db.query('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run('setting.' + name, value);
      }
    } finally { db.close(); }
    const key = canaryKey();
    await new SecretStore(child, keychain).set('openai', key);
    const original = readFileSync(path);
    app = openApp(temporary.home, { keychain, logsPath: ':memory:', ...(desktop && { projectFiles: projectFiles() }) });
    const choose = () => call(undefined, 'POST', 'ai-main', { project: ids.north });
    const copies = () => [...keychain.entries.values()].filter(value => value === key).length;
    expect(copies()).toBe(1);
    if (version === 24) {
      const before = meta(temporary.home);
      for (let attempt = 0; attempt < 2; attempt++) {
        await expect(choose()).rejects.toMatchObject({ code: 'workspace_missing' });
        expect(meta(temporary.home)).toEqual(before);
        expect(readFileSync(path)).toEqual(original);
        expect(copies()).toBe(1);
      }
      expect(listBackups(child)).toHaveLength(0);
    } else {
      await choose();
      expect(listBackups(child)).toHaveLength(1);
      const upgraded = new Database(path, { readonly: true });
      try { expect(upgraded.query('PRAGMA user_version').get()).toEqual({ user_version: 23 }); }
      finally { upgraded.close(); }
      expect(copies()).toBe(2);
    }
  });
}

for (const desktop of [false, true]) {
  test(`an unavailable sole choice stays undecided until restored, service=${desktop}`, async () => {
    const ids = older({ first: {}, north: CLOUD });
    const path = databasePath(folder(ids.north!));
    const setVersion = (version: number) => {
      const db = new Database(path, { readwrite: true, create: false });
      try { db.run(`PRAGMA user_version = ${version}`); } finally { db.close(); }
    };
    setVersion(24);
    for (let attempt = 0; attempt < 2; attempt++) {
      app = openApp(temporary.home, { keychain, logsPath: ':memory:', ...(desktop && { projectFiles: projectFiles() }) });
      expect(app.store.shared!.settled()).toBe(false);
      expect((await call<MainChoice>(undefined, 'GET', 'ai-main')).choices).toEqual([]);
      expect(app.db.query('SELECT count(*) AS n FROM local_projects').get()).toEqual({ n: 2 });
      shut();
    }
    setVersion(23);
    app = openApp(temporary.home, { keychain, logsPath: ':memory:', ...(desktop && { projectFiles: projectFiles() }) });
    expect((await call<MainChoice>(undefined, 'GET', 'ai-main')).choices.map(choice => choice.id)).toEqual([ids.north!]);
  });
}
