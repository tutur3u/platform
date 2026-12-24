// A project whose own key cannot be read never goes on with the key for all in silence, and the person hears once that a default was made. Everything is invented.
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { chmodSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type AppOptions, openApp } from '../src/app';
import { openDatabase } from '../src/db/database';
import { Store } from '../src/db/store';
import type { MindStatus } from '../src/mind/types';
import { databasePath } from '../src/paths';
import { SecretStore } from '../src/secrets/store';
import { dispatch } from '../src/server/router';
import type { AiScope, MainChoice } from '../src/server/shared-routes';
import { canaryKey, memoryKeychain, temporaryHome } from './helpers';

let temporary: ReturnType<typeof temporaryHome>;
let keychain: ReturnType<typeof memoryKeychain>;
let app: ReturnType<typeof openApp> | undefined;
let sent: string[];
let answers: string[];
let ids: Record<string, string>;
const CLOUD = { 'default.ask.provider': 'openai', 'default.ask.model': 'gpt-test' };
const heard = async (input: Request | string | URL, init?: RequestInit) => {
  sent.push(new Request(input, init).headers.get('authorization') ?? '');
  return new Response('{"error":{"message":"no"}}', { status: 400, headers: { 'content-type': 'application/json' } });
};
const open = () => { app = openApp(temporary.home, { keychain, logsPath: ':memory:', fetch: heard as AppOptions['fetch'], localFetch: (async () => { throw new Error('offline'); }) as AppOptions['localFetch'] }); };
const shut = () => { app?.close(); app = undefined; };
const call = async <T>(project: string | undefined, method: string, path: string, body?: object) => {
  const answer = await dispatch(app!.routes, new Request(`http://localhost/api/${path}`, {
    method, body: body && JSON.stringify(body), headers: { 'content-type': 'application/json', ...(project && { 'x-lumen-project': project }) },
  }));
  answers.push(JSON.stringify(answer));
  return answer as T;
};
const scope = (id: string) => call<AiScope>(id, 'GET', 'ai-scope');
const home = () => join(temporary.home, 'projects', ids.North!);
const file = () => join(home(), 'secrets.json');
const aside = () => readdirSync(home()).filter((name) => name.startsWith('secrets.json.unreadable-'));
const ask = async (id: string) => {
  await call(id, 'POST', 'collections/default-notes/records', { data: { title: 'Harbour', body: 'The harbour opens at nine.' } });
  return call(id, 'POST', 'collections/default-notes/ask', { provider: 'openai', model: 'gpt-test', question: 'When does the harbour open?' });
};

/** A data folder as an older Lumen left it. */
function older(rows: Record<string, Record<string, string>>) {
  open();
  const { id: workspace } = app!.db.query('SELECT id FROM local_workspaces').get() as { id: string };
  ids = {};
  for (const name of Object.keys(rows)) if (name !== 'first') {
    ids[name] = crypto.randomUUID();
    app!.db.query('INSERT INTO local_projects (id, name, workspace_id, created_at) VALUES (?, ?, ?, 1)').run(ids[name]!, name, workspace);
  }
  shut();
  for (const [name, settings] of Object.entries(rows)) {
    const folder = name === 'first' ? temporary.home : join(temporary.home, 'projects', ids[name]!);
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    const db = openDatabase(databasePath(folder));
    db.run("DELETE FROM meta WHERE key LIKE 'setting.ai.%'");
    for (const [key, value] of Object.entries(settings)) new Store(db).setSetting(key, value);
    db.close();
  }
}

/** A project with keys in a file of its own, and a key for all. Returns the key for all. */
async function twoKeys(own: Record<string, string>) {
  older({ first: CLOUD, North: CLOUD });
  const store = new SecretStore(home(), keychain);
  await store.useFile();
  for (const [name, key] of Object.entries(own)) await store.set(name, key);
  const everywhere = canaryKey();
  await new SecretStore(temporary.home, keychain).set('openai', everywhere);
  return everywhere;
}
const pass = async (id: string) => {
  const before = (await call<MindStatus>(id, 'GET', 'mind/status')).lastPass?.at;
  await Bun.sleep(2);
  await call(id, 'POST', 'mind/run');
  for (let i = 0; (await call<MindStatus>(id, 'GET', 'mind/status')).lastPass?.at === before; i += 1) { if (i > 1_000) throw new Error('No pass'); await Bun.sleep(5); }
};
/** Neither a question nor background work sends anything. */
const refused = async (id: string) => {
  await call(id, 'PUT', 'mind/settings', { ai: true });
  await pass(id);
  expect((await call<MindStatus>(id, 'GET', 'mind/status')).ai.state).not.toBe('ask');
  await expect(ask(id)).rejects.toThrow('own_key_unreadable');
  await expect(call(id, 'POST', 'keys/openai/allow')).rejects.toThrow('own_key_unreadable');
  expect(sent).toEqual([]);
};

beforeEach(() => { temporary = temporaryHome(); keychain = memoryKeychain(); sent = []; answers = []; });
afterEach(() => { shut(); temporary.cleanup(); });

const BROKEN: [string, () => void][] = [
  ['damaged', () => writeFileSync(file(), '{damaged')],
  ['open to others', () => chmodSync(file(), 0o644)],
];
for (const [why, harm] of BROKEN) test(`a key file that is ${why}: nothing is sent, and the key can be entered again`, async () => {
  const [mine, again] = [canaryKey(), canaryKey()];
  const everywhere = await twoKeys({ openai: mine });
  harm();
  const left = readFileSync(file(), 'utf8');
  open();
  const id = ids.North!;
  expect((await scope(id)).lost).toEqual({ openai: 'file', anthropic: 'file', google: 'file', 'tuturuuu-ai': 'file', firecrawl: 'file' });
  const status = await call<{ providers: { name: string; active: string | null; slots: unknown[] }[] }>(id, 'GET', 'keys');
  expect(status.providers.find(({ name }) => name === 'openai')).toMatchObject({ active: null, slots: [] });
  await refused(id);
  // Looking and failing changed nothing.
  expect(aside()).toEqual([]);
  expect(readFileSync(file(), 'utf8')).toBe(left);
  await expect(call(id, 'PUT', 'keys/openai', { value: 'no', again: true })).rejects.toThrow('invalid_key');
  expect(aside()).toEqual([]);

  await call(id, 'PUT', 'keys/openai', { value: again, again: true });
  expect(aside()).toHaveLength(1);
  expect(readFileSync(join(home(), aside()[0]!), 'utf8')).toBe(left);
  expect(statSync(join(home(), aside()[0]!)).mode & 0o777).toBe(0o600);
  const now = await scope(id);
  expect(now.lost).toEqual({ anthropic: 'file', google: 'file', 'tuturuuu-ai': 'file', firecrawl: 'file' });
  expect(now.keys.openai).toBe(true);
  await ask(id).catch(() => {});
  expect(sent).toEqual([`Bearer ${again}`]);
  // The key for all is as it was, and so is what the project does after a restart.
  expect(await new SecretStore(temporary.home, keychain).get('openai')).toBe(everywhere);
  shut(); open();
  expect((await scope(id)).lost).toEqual(now.lost);
  await call(id, 'PUT', 'ai-scope', { key: 'google', own: false });
  expect((await scope(id)).lost).toEqual({ anthropic: 'file', 'tuturuuu-ai': 'file', firecrawl: 'file' });
  for (const key of [mine, again, everywhere]) expect(answers.join()).not.toContain(key);
});

test('the key for all is used after one press, and only for that provider', async () => {
  const everywhere = await twoKeys({ openai: canaryKey() });
  writeFileSync(file(), 'null');
  open();
  const id = ids.North!;
  const { lost, older: old } = await call<AiScope>(id, 'PUT', 'ai-scope', { key: 'openai', own: false });
  expect([lost.openai, lost.google, old]).toEqual([undefined, 'file', []]);
  await ask(id).catch(() => {});
  expect(sent).toEqual([`Bearer ${everywhere}`]);
  // What the person was asked is over, so a key from a window that still shows it is saved nowhere.
  await expect(call(id, 'PUT', 'keys/openai', { value: canaryKey(), again: true })).rejects.toThrow('key_slot_changed');
  expect(await new SecretStore(temporary.home, keychain).get('openai')).toBe(everywhere);
  expect(aside()).toEqual([]);
});

test('a file put back by hand is used again, and nothing was written down about it', async () => {
  const mine = canaryKey();
  await twoKeys({ openai: mine });
  const good = `${temporary.home}/good`;
  renameSync(file(), good);
  writeFileSync(file(), '{damaged', { mode: 0o600 });
  open();
  const id = ids.North!;
  await refused(id);
  rmSync(file());
  renameSync(good, file());
  const now = await scope(id);
  expect([now.lost, now.keys.openai, now.keys.google]).toEqual([{}, true, false]);
  await ask(id).catch(() => {});
  expect(sent).toEqual([`Bearer ${mine}`]);
});

test('a file that breaks while Lumen runs says the same', async () => {
  await twoKeys({ openai: canaryKey() });
  open();
  const id = ids.North!;
  expect((await scope(id)).lost).toEqual({});
  writeFileSync(file(), '{damaged');
  expect((await scope(id)).lost.openai).toBe('file');
  await refused(id);
});

test('a damaged record of keychain keys offers the key for all alone and is left as it is', async () => {
  older({ first: CLOUD, North: CLOUD });
  await new SecretStore(home(), keychain).set('openai', canaryKey());
  const everywhere = canaryKey();
  await new SecretStore(temporary.home, keychain).set('openai', everywhere);
  const record = join(home(), 'key-generations.json');
  writeFileSync(record, '{damaged');
  open();
  const id = ids.North!;
  expect((await scope(id)).lost.openai).toBe('record');
  await call(id, 'GET', 'keys');
  await refused(id);
  await expect(call(id, 'PUT', 'keys/openai', { value: canaryKey(), again: true })).rejects.toThrow('key_slot_changed');
  expect(readFileSync(record, 'utf8')).toBe('{damaged');
  await call(id, 'PUT', 'ai-scope', { key: 'openai', own: false });
  await ask(id).catch(() => {});
  expect(sent).toEqual([`Bearer ${everywhere}`]);
});

test('an upgrade that makes the first project the default says so until somebody read it', async () => {
  const made = async () => (await call<MainChoice>(undefined, 'GET', 'ai-main')).made;
  older({ first: CLOUD, North: CLOUD });
  open();
  const { name } = app!.db.query('SELECT name FROM local_projects WHERE id = ?').get(app!.rootProjectId) as { name: string };
  expect(await made()).toBe(name);
  shut(); open();
  expect(await made()).toBe(name);
  const lines = () => (app!.db.query('SELECT count(*) AS n FROM audit_events').get() as { n: number }).n;
  const before = lines();
  await call(undefined, 'POST', 'ai-main/seen');
  expect(lines()).toBe(before);
  expect(await made()).toBeUndefined();
  shut(); open();
  expect(await made()).toBeUndefined();
});

test.each([
  ['a new data folder', {}], ['one project', { first: CLOUD }], ['no model anywhere', { first: {}, North: {} }], ['a question instead', { first: {}, North: CLOUD }],
] as [string, Record<string, Record<string, string>>][])('nothing is said with %s', async (_, rows) => {
  if (Object.keys(rows).length) older(rows);
  open();
  expect((await call<MainChoice>(undefined, 'GET', 'ai-main')).made).toBeUndefined();
});
