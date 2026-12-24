// A key that background work may use, in a second project and through the whole app: what the person allowed or ended has
// to arrive at the last check before a request leaves. Keys, models and answers are invented, and no real keychain is touched.
import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import { type AppOptions, openApp } from '../src/app';
import { InsightsService } from '../src/insights/service';
import type { KeyUse } from '../src/secrets/key-reads';
import { QuietKeychain } from '../src/secrets/quiet-keychain';
import { SecretStore } from '../src/secrets/store';
import { dispatch } from '../src/server/router';
import type { KeyStatus } from '../src/ui/keys-api';
import { fakeGoogle } from './fake-google';
import { canaryKey, memoryKeychain, temporaryHome } from './helpers';

const MODEL = { 'default.ask.provider': 'openai', 'default.ask.model': 'gpt-test' };
const INDEX = { provider: 'google', model: 'gemini-embedding-2', consent: true };

let temporary: ReturnType<typeof temporaryHome>;
let keychain: ReturnType<typeof memoryKeychain>;
let app: ReturnType<typeof openApp> | undefined;
let google: ReturnType<typeof fakeGoogle>;
/** The keys that left with a request to the model for questions. */
let sent: (string | null)[];
let restore: (() => void)[];

/** A new run of a signed Lumen on the same folder. Its clock jumps, so a person's last use of the keychain is always long ago. */
function start(autopilot = false) {
  app?.close();
  let now = 0;
  const quiet = new QuietKeychain(keychain, { identity: 'a'.repeat(64), windows: () => true, locked: () => false, unlock: async () => false }, () => (now += 60_000));
  app = openApp(temporary.home, {
    keychain: quiet, logsPath: ':memory:', autopilot, localFetch: async () => { throw new Error('no local server'); },
    fetch: (async (input: Request | string | URL, init?: RequestInit) => {
      if (String(input instanceof Request ? input.url : input).includes('googleapis')) return google.fetch(input as string, init);
      sent.push(new Request(input, init).headers.get('authorization')?.replace('Bearer ', '') ?? null);
      return new Response('{"error":{"message":"no"}}', { status: 401, headers: { 'content-type': 'application/json' } });
    }) as AppOptions['fetch'],
  });
}
const call = <T>(project: string, method: string, path: string, body?: object) => dispatch(app!.routes, new Request(`http://localhost/api/${path}`, {
  method, body: body && JSON.stringify(body), headers: { 'content-type': 'application/json', 'x-lumen-project': project },
})) as Promise<T>;
const until = async (what: string, done: () => boolean | Promise<boolean>, ms = 20_000) => {
  for (const end = Date.now() + ms; !await done();) { if (Date.now() > end) throw new Error(`Not reached: ${what}`); await Bun.sleep(5); }
};
const lastPass = async (id: string) => (await call<{ lastPass: { at: number } | null }>(id, 'GET', 'mind/status')).lastPass?.at;
/** Lumen starts again and works by itself for one whole pass. A pass the person asks for would count as their own request. */
async function restarted(id: string) {
  start(true);
  expect(await lastPass(id)).toBeUndefined();
  await until('a pass', async () => await lastPass(id) !== undefined);
}
const use = async (id: string, provider = 'openai') => (await call<KeyStatus>(id, 'GET', 'keys')).providers.find(({ name }) => name === provider)?.background;
/** The person ends the use of a key right after background work got it, whichever project asked and whichever store gave it. `ready` leaves out a read that sends nothing. */
function endedAfterReading(ready = () => true) {
  const get = SecretStore.prototype.get;
  let times = 0;
  const spy = spyOn(SecretStore.prototype, 'get').mockImplementation(async function (this: SecretStore, provider: string, how?: KeyUse) {
    const value = await get.call(this, provider, how);
    if (how === 'background' && value && ready()) { times += 1; this.background.withdraw(provider); }
    return value;
  });
  restore.push(() => spy.mockRestore());
  return () => times;
}
/** A second project with records, a key and background AI. The person has allowed nothing yet. */
async function project(name: string, key: string) {
  const { id } = await call<{ id: string }>('', 'POST', 'workspaces', { name, project: name });
  for (let at = 0; at < 6; at += 1) await call(id, 'POST', 'collections/default-notes/records', { data: { title: `Note ${at}`, body: 'Text' } });
  await call(id, 'PUT', 'keys/openai', { value: key });
  await call(id, 'PUT', 'settings', { values: MODEL });
  await call(id, 'PUT', 'mind/settings', { ai: true });
  return id;
}

beforeEach(() => { temporary = temporaryHome(); keychain = memoryKeychain(); google = fakeGoogle(); sent = []; restore = []; });
afterEach(() => { for (const undo of restore) undo(); app?.close(); app = undefined; temporary.cleanup(); });

test('a second project: allowed once, then background work goes on after a restart', async () => {
  start();
  const key = canaryKey();
  const id = await project('North', key);
  await restarted(id);
  expect([await use(id), sent]).toEqual(['ask', []]);
  await call(id, 'POST', 'keys/openai/allow');
  await restarted(id);
  expect(await use(id)).toBe('allowed');
  expect(sent.length).toBeGreaterThan(0);
  expect(new Set(sent)).toEqual(new Set([key]));
});

test('a second project: ended after background work got the key, and nothing leaves', async () => {
  start();
  const id = await project('North', canaryKey());
  await call(id, 'POST', 'keys/openai/allow');
  const times = endedAfterReading();
  await restarted(id);
  expect([times(), await use(id), sent]).toEqual([1, 'withdrawn', []]);
  await restarted(id);
  expect([times(), sent]).toEqual([1, []]);
});

for (const ended of [false, true]) test(`a second project: texts for the index on the internet ${ended ? 'stay here when the use of the key was ended meanwhile' : 'leave with the allowed key'}`, async () => {
  start();
  const id = await project('North', canaryKey());
  await call(id, 'PUT', 'mind/settings', { ai: false });
  await call(id, 'PUT', 'keys/google', { value: canaryKey(['AI', 'za']) });
  await call(id, 'POST', 'keys/google/allow');
  await call(id, 'POST', 'embeddings/cloud', INDEX);
  start(true);
  // The index looks once whether its key is still saved. Only before texts leave does it ask what they may cost.
  const cost = spyOn(InsightsService.prototype, 'budget');
  restore.push(() => cost.mockRestore());
  const times = ended ? endedAfterReading(() => cost.mock.calls.length > 0) : () => 1;
  await use(id, 'google');
  await until('the key was used', () => ended ? times() > 0 : google.sent.length > 0);
  await Bun.sleep(100);
  expect(google.sent.length > 0).toBe(!ended);
  expect(await use(id, 'google')).toBe(ended ? 'withdrawn' : 'allowed');
});
