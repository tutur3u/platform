// Which keys background work may use when projects share one: the choice belongs to the key, wherever it is saved.
// Everything is invented, and no real keychain is touched.
import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import { openDatabase } from '../src/db/database';
import { Store } from '../src/db/store';
import { databasePath } from '../src/paths';
import { BackgroundKeys } from '../src/secrets/background-keys';
import type { KeyUse } from '../src/secrets/key-reads';
import { waitsForKey } from '../src/secrets/key-use';
import { QuietKeychain } from '../src/secrets/quiet-keychain';
import { SecretStore } from '../src/secrets/store';
import { dispatch } from '../src/server/router';
import { ProjectKeys } from '../src/shared/keys';
import type { KeyStatus } from '../src/ui/keys-api';
import { canaryKey, memoryKeychain, temporaryHome } from './helpers';

const CLOUD = { 'default.ask.provider': 'openai', 'default.ask.model': 'gpt-test' };

let temporary: ReturnType<typeof temporaryHome>;
let keychain: QuietKeychain;
let app: ReturnType<typeof openApp> | undefined;

const start = () => {
  app = openApp(temporary.home, { keychain, logsPath: ':memory:', fetch: async () => { throw new Error('offline'); }, localFetch: async () => { throw new Error('offline'); } });
};
const stop = () => { app?.close(); app = undefined; };
const call = <T>(project: string, method: string, path: string, body?: object) => dispatch(app!.routes, new Request(`http://localhost/api/${path}`, {
  method, body: body && JSON.stringify(body), headers: { 'content-type': 'application/json', ...(project && { 'x-lumen-project': project }) },
})) as Promise<T>;
const project = async (name: string) => (await call<{ id: string }>('', 'POST', 'workspaces', { name, project: name })).id;
const folder = (id: string) => join(temporary.home, 'projects', id);
const allowed = (home: string) => existsSync(join(home, 'key-allowed.json'));
const use = async (id: string) => (await call<KeyStatus>(id, 'GET', 'keys')).providers.find(({ name }) => name === 'openai')?.background;

beforeEach(() => {
  let now = 0;
  temporary = temporaryHome();
  keychain = new QuietKeychain(memoryKeychain(), { identity: 'a'.repeat(64), windows: () => true, locked: () => false, unlock: async () => false }, () => (now += 60_000));
});
afterEach(() => { stop(); temporary.cleanup(); });

test('a key for all projects is allowed and ended for all of them, from any of them', async () => {
  start();
  const [north, south] = [await project('North'), await project('South')];
  await call(north, 'PUT', 'keys/openai', { value: canaryKey() });
  expect(await Promise.all(['', north, south].map(use))).toEqual(['ask', 'ask', 'ask']);
  await call(south, 'POST', 'keys/openai/allow');
  expect(await Promise.all(['', north, south].map(use))).toEqual(['allowed', 'allowed', 'allowed']);
  await call(north, 'DELETE', 'keys/openai/allow');
  expect(await Promise.all(['', north, south].map(use))).toEqual(['withdrawn', 'withdrawn', 'withdrawn']);
  expect([north, south].map(folder).map(allowed)).toEqual([false, false]);
});

test('a key of the project itself is allowed for itself, and says nothing about the one for all', async () => {
  start();
  const north = await project('North');
  await call('', 'PUT', 'keys/openai', { value: canaryKey() });
  await call(north, 'PUT', 'ai-scope', { key: 'openai', own: true });
  await call(north, 'PUT', 'keys/openai', { value: canaryKey() });
  await call(north, 'POST', 'keys/openai/allow');
  expect([await use(''), await use(north)]).toEqual(['ask', 'allowed']);
  await call('', 'POST', 'keys/openai/allow');
  await call(north, 'DELETE', 'keys/openai/allow');
  expect([await use(''), await use(north)]).toEqual(['allowed', 'withdrawn']);
  // Only Allow brings back what was ended, and again only for the project's own key.
  await call('', 'DELETE', 'keys/openai/allow');
  await call(north, 'POST', 'keys/openai/allow');
  expect([await use(''), await use(north)]).toEqual(['withdrawn', 'allowed']);
});

for (const ended of [true, false]) test(`"Try again" after a refusal only reads the key: background work ${ended ? 'that was ended stays ended' : 'nobody decided about still waits'}, in every project`, async () => {
  start();
  const [north, south] = [await project('North'), await project('South')];
  await call(north, 'PUT', 'keys/openai', { value: canaryKey() });
  if (ended) await call(north, 'DELETE', 'keys/openai/allow');
  stop();
  start();
  const chat = () => app!.generation.workspaceText({ provider: 'openai', model: 'gpt-test', operation: 'ask', system: 's', prompt: 'p' });
  const all = () => Promise.all(['', north, south].map(use));
  const state = ended ? 'withdrawn' : 'ask';
  const refused = spyOn(keychain, 'get').mockImplementation(async () => { throw Object.assign(new Error('no'), { code: 'ERR_SECRETS_USER_CANCELED' }); });
  await expect(chat()).rejects.toThrow('key_denied');
  await expect(call(south, 'POST', 'keys/openai/allow', { again: true })).rejects.toThrow('key_denied');
  refused.mockRestore();
  expect(await call<unknown>(south, 'POST', 'keys/openai/allow', { again: true })).toEqual({ ok: true });
  expect((await call<KeyStatus>(south, 'GET', 'keys')).providers.find(({ name }) => name === 'openai')?.access).toBe('read');
  expect([await all(), allowed(temporary.home)]).toEqual([[state, state, state], ended]);
  await expect(app!.secrets.get('openai', 'background')).rejects.toThrow('key_waiting');
  expect(waitsForKey(app!.secrets, 'openai')).toBe(true);
  // What the person does themselves still counts as before: a chat is a yes where nothing was ended, Allow key always.
  expect(await chat().then(() => '', (error: Error) => error.message)).not.toMatch(/^key/);
  expect(await use(north)).toBe(ended ? 'withdrawn' : 'allowed');
  await call(south, 'POST', 'keys/openai/allow');
  expect(await all()).toEqual(['allowed', 'allowed', 'allowed']);
});

test('the key for the web is for a person alone: background work is not offered it, and nothing is recorded', async () => {
  start();
  const key = canaryKey();
  await call('', 'PUT', 'keys/firecrawl', { value: key });
  const web = async () => (await call<KeyStatus>('', 'GET', 'keys')).providers.find(({ name }) => name === 'firecrawl');
  expect(await web()).toMatchObject({ access: 'unread', background: null });
  await call('', 'POST', 'keys/firecrawl/allow');
  expect(await web()).toMatchObject({ access: 'read', background: null });
  expect(await app!.secrets.get('firecrawl')).toBe(key);
  await expect(app!.secrets.get('firecrawl', 'background')).rejects.toThrow('key_waiting');
  expect(allowed(temporary.home)).toBe(false);
});

for (const own of [false, true]) test(`the last check before a request leaves knows whose it is, for ${own ? 'a key of the project' : 'the key for all'}`, async () => {
  const key = canaryKey();
  const all = new SecretStore(temporary.home, keychain);
  mkdirSync(join(temporary.home, 'own'), { mode: 0o700 });
  const mine = new SecretStore(join(temporary.home, 'own'), keychain);
  await (own ? mine : all).set('openai', key);
  const settings = { getSetting: () => null, setSetting: () => {}, staysHere: false, defaultsSettled: true } as unknown as ConstructorParameters<typeof ProjectKeys>[0];
  const keys = new ProjectKeys(settings, mine, all);
  const store = keys.of('openai');
  expect(store === mine).toBe(own);
  expect(await keys.get('openai')).toBe(key);
  const current = (how?: KeyUse) => keys.isCurrent('openai', key, how);
  expect([current(), current('background')]).toEqual([true, true]);
  store.background.withdraw('openai');
  expect([current(), current('person')]).toEqual([true, true]);
  expect(() => current('background')).toThrow('key_waiting');
  await expect(keys.get('openai', 'background')).rejects.toThrow('key_waiting');
  expect(await keys.get('openai')).toBe(key);
});

/** As an older Lumen left it: only the second project has a model and a key. */
async function older(ended: boolean) {
  start();
  const north = await project('North');
  stop();
  for (const [home, settings] of [[temporary.home, {}], [folder(north), CLOUD]] as const) {
    const db = openDatabase(databasePath(home));
    db.run("DELETE FROM meta WHERE key LIKE 'setting.ai.%' OR key LIKE 'setting.default.%'");
    for (const [key, value] of Object.entries(settings)) new Store(db).setSetting(key, value);
    db.close();
  }
  const there = new SecretStore(folder(north), keychain);
  await there.set('openai', canaryKey());
  if (ended) there.background.withdraw('openai');
  start();
  return { north, there };
}

for (const ended of [false, true]) test(`choosing a project as the default ${ended ? 'keeps ended what was ended there' : 'allows nothing'}`, async () => {
  const { north, there } = await older(ended);
  await call('', 'POST', 'ai-main', { project: north });
  const state = ended ? 'withdrawn' : 'ask';
  expect([await use(''), await use(north), there.background.state('openai')]).toEqual([state, state, state]);
  expect([temporary.home, folder(north)].map(allowed)).toEqual([ended, ended]);
});

test('a key is not copied for all projects while it cannot be written down that it was ended', async () => {
  const { north } = await older(true);
  const full = spyOn(BackgroundKeys.prototype, 'withdraw').mockImplementation(() => { throw new Error('no space'); });
  try {
    await expect(call('', 'POST', 'ai-main', { project: north })).rejects.toThrow('no space');
  } finally {
    full.mockRestore();
  }
  expect(await app!.secrets.has('openai')).toBe(false);
  await call('', 'POST', 'ai-main', { project: north });
  expect([await app!.secrets.has('openai'), await use('')]).toEqual([true, 'withdrawn']);
});
