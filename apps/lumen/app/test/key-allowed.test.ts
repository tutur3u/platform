// Once a person has allowed a key, background work reads it by itself after a restart, and no such read raises a
// window. The keychain is a stand-in that behaves as Apple's published source reads: one switch for the windows of a
// process, the right to show the unlock window taken each time the keychain is opened, a keychain that stays open for
// 5 seconds after a call, and a list per entry of the programs that may read it. No real keychain is touched.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type AppOptions, openApp } from '../src/app';
import { cloudConfig, embedCloud } from '../src/embeddings/cloud';
import { LumenError } from '../src/errors';
import type { MindStatus } from '../src/mind/types';
import { KeyReads } from '../src/secrets/key-reads';
import { waitsForKey } from '../src/secrets/key-use';
import type { MacKeychain } from '../src/secrets/mac-keychain';
import { QuietKeychain, withoutWindows } from '../src/secrets/quiet-keychain';
import { type Keychain, SecretStore } from '../src/secrets/store';
import { dispatch } from '../src/server/router';
import { canaryKey, memoryKeychain, temporaryHome } from './helpers';

const SIGNED = 'a'.repeat(64);
const OTHER = 'b'.repeat(64);
const PROVIDERS = ['openai', 'anthropic', 'google', 'tuturuuu-ai'];

/** The Mac: what stays when Lumen restarts. */
function mac() {
  const entries = new Map<string, { value: string; trusted: string[] }>();
  const state = { locked: false, answer: 'always' as 'always' | 'once' | 'deny', unlocks: true as boolean | 'never', confirms: true, hold: null as Promise<void> | null, broken: false,
    /** Milliseconds of the clock, what happens right before an entry is read, and the words of macOS's errors. */
    now: 0, before: () => {}, message: 'from macOS' };
  const seen = { windows: [] as string[], unlockStarts: 0, reads: 0 };
  const failure = (code: string) => Object.assign(new Error(state.message), { code });

  /** One process of a program signed as `identity`. */
  function program(identity: string) {
    let windows = true;
    let kept: { mayUnlock: boolean; until: number } | undefined;
    const open = () => {
      if (!kept || kept.until < state.now) kept = { mayUnlock: windows, until: 0 };
      kept.until = state.now + 5_000;
      return kept;
    };
    const unlocked = async () => {
      const { mayUnlock } = open();
      state.before();
      if (!state.locked) return;
      if (!mayUnlock) throw failure('ERR_SECRETS_AUTH_FAILED');
      seen.windows.push('unlock');
      if (state.unlocks === 'never') await new Promise(() => {});
      if (!state.unlocks) throw failure('ERR_SECRETS_USER_CANCELED');
      state.locked = false;
    };
    const system: Keychain = {
      async get({ name }) {
        seen.reads += 1;
        const allowed = windows;
        if (state.hold) await state.hold;
        if (state.broken) throw failure('ERR_SECRETS_PLATFORM_ERROR');
        open();
        const entry = entries.get(name);
        if (!entry) return null;
        await unlocked();
        if (entry.trusted.includes(identity)) return entry.value;
        if (!allowed) throw failure('ERR_SECRETS_AUTH_FAILED');
        seen.windows.push('entry');
        if (state.answer === 'deny') throw failure('ERR_SECRETS_USER_CANCELED');
        if (state.answer === 'always') entry.trusted.push(identity);
        return entry.value;
      },
      async set({ name, value }) { await unlocked(); entries.set(name, { value, trusted: [identity] }); },
      async delete({ name }) { await unlocked(); return entries.delete(name); },
    };
    const calls: MacKeychain = {
      identity,
      windows(on) { if (!state.confirms) return false; windows = on; return true; },
      locked: () => state.locked,
      async unlock() {
        seen.unlockStarts += 1;
        // Closed, or ended by the system after its time: both say no.
        if (state.unlocks === true) state.locked = false;
        return state.unlocks === true;
      },
    };
    return { system, calls, quiet: new QuietKeychain(system, calls, () => state.now), windowsOn: () => windows };
  }
  return { entries, state, seen, program };
}

let temporary: ReturnType<typeof temporaryHome>;
let home: string;
let computer: ReturnType<typeof mac>;
let sent: (string | null)[];
let app: ReturnType<typeof openApp> | undefined;
let keys: Record<string, string>;

const provider = async (input: Request | string | URL, init?: RequestInit) => {
  sent.push(new Request(input, init).headers.get('authorization')?.replace('Bearer ', '') ?? null);
  return Response.json({
    id: 'resp_1', created_at: 1, model: 'm',
    output: [{ type: 'message', id: 'msg_1', role: 'assistant', content: [{ type: 'output_text', text: 'Hello there', annotations: [] }] }],
    usage: { input_tokens: 1, output_tokens: 1 },
  });
};
/** A new run of the service, signed as `identity`. */
function start(identity = SIGNED, options: AppOptions = {}) {
  app?.close();
  app = openApp(home, {
    keychain: computer.program(identity).quiet, logsPath: ':memory:', fetch: provider as AppOptions['fetch'],
    localFetch: async () => { throw new Error('no local server'); }, ...options,
  });
  return app;
}
/** A new run that only holds the keys of a folder. */
const store = (identity = SIGNED, folder = home) => new SecretStore(folder, computer.program(identity).quiet);
const call = <T>(method: string, path: string, body?: unknown) => dispatch(app!.routes, new Request(`http://localhost${path}`, {
  method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
})) as Promise<T>;
const code = (work: Promise<unknown>) => work.then(() => 'done', (error) => (error instanceof LumenError ? error.code : String(error)));
const quietly = (secrets: SecretStore, name = 'openai') => secrets.get(name, 'background');
const ask = (extra: object = {}) => app!.generation.workspaceText({ provider: 'openai', model: 'gpt-test', operation: 'ask', system: 's', prompt: 'p', ...extra });
const background = async (name = 'openai') => (await app!.secrets.status()).providers.find((item) => item.name === name)?.background;
const file = () => join(home, 'key-allowed.json');
const saved = () => JSON.parse(readFileSync(file(), 'utf8')) as { allowed: Record<string, { account: string; identity: string; seal: string }>; withdrawn: string[] };

beforeEach(async () => {
  temporary = temporaryHome();
  home = temporary.home;
  computer = mac();
  sent = [];
  keys = {};
  const first = store();
  for (const name of PROVIDERS) { keys[name] = canaryKey(); await first.set(name, keys[name]); }
  computer.seen.reads = 0;
});
afterEach(() => { app?.close(); app = undefined; temporary.cleanup(); });

describe('allowed once, then a restart', () => {
  test('background work waits before, and reads the key by itself after', async () => {
    start();
    expect(await background()).toBe('ask');
    expect(waitsForKey(app!.secrets, 'openai')).toBe(true);
    expect(await code(quietly(app!.secrets))).toBe('key_waiting');
    expect(computer.seen.reads).toBe(0);
    await call('POST', '/api/keys/openai/allow');
    expect(await background()).toBe('allowed');

    start();
    expect(waitsForKey(app!.secrets, 'openai')).toBe(false);
    expect(await code(ask({ background: true }))).toBe('done');
    expect(sent).toEqual([keys.openai!]);
    expect(computer.seen).toEqual({ windows: [], unlockStarts: 0, reads: 2 });
    // Kept for this run, as after a person's request.
    await quietly(app!.secrets);
    expect(computer.seen.reads).toBe(2);
  });

  test('a request the person makes allows it as well', async () => {
    start();
    expect(await code(ask())).toBe('done');
    expect(await quietly(store())).toBe(keys.openai!);
    expect(computer.seen.windows).toEqual([]);
  });

  test('viewing a key, choosing one or saving one does not', async () => {
    const run = store();
    await run.getStored('openai');
    await run.set('google', canaryKey());
    expect(existsSync(file())).toBe(false);
    expect(await code(quietly(store()))).toBe('key_waiting');
  });

  test('ten reads at once are one read of the keychain', async () => {
    await store().get('openai');
    const run = store();
    computer.seen.reads = 0;
    expect(new Set(await Promise.all(Array.from({ length: 10 }, () => quietly(run))))).toEqual(new Set([keys.openai!]));
    expect(computer.seen.reads).toBe(1);
  });

  test('the file and every answer hold no key', async () => {
    start();
    for (const name of PROVIDERS) await call('POST', `/api/keys/${name}/allow`);
    const all = readFileSync(file(), 'utf8') + JSON.stringify(await call('GET', '/api/keys')) + Bun.inspect(app!.secrets, { depth: 20 });
    for (const value of Object.values(keys)) for (let at = 0; at + 12 <= value.length; at += 1) expect(all.includes(value.slice(at, at + 12))).toBe(false);
    expect(statSync(file()).mode & 0o777).toBe(0o600);
    expect(Object.keys(saved())).toEqual(['allowed', 'withdrawn']);
  });
});

test('no piece of a key in the data folder, an answer, the log or an error, also when macOS names it in its own', async () => {
  computer.state.message = `failed for ${keys.openai}`;
  const errors: string[] = [];
  const keep = (work: Promise<unknown>) => work.then(() => {}, (error) => { errors.push(Bun.inspect(error, { depth: 9 })); });
  start();
  await call('POST', '/api/keys/openai/allow');
  for (const entry of computer.entries.values()) entry.trusted = [];
  start();
  await keep(quietly(app!.secrets));
  await keep(ask({ background: true }));
  computer.state.answer = 'deny';
  await keep(app!.secrets.get('openai'));
  Object.assign(computer.state, { locked: true, unlocks: false });
  await keep(app!.secrets.get('google'));
  expect(errors.length).toBe(4);
  let all = errors.join('\n') + JSON.stringify(await call('GET', '/api/keys')) + JSON.stringify(app!.logger.list());
  for (const item of readdirSync(home, { recursive: true, withFileTypes: true })) if (item.isFile()) all += readFileSync(join(item.parentPath, item.name), 'latin1');
  const secret = keys.openai!;
  for (let at = 10; at + 10 <= secret.length; at += 1) expect(all.includes(secret.slice(at, at + 10))).toBe(false);
});

describe('a remembered key starts nothing by itself', () => {
  const day = async () => { for (let round = 0; round < 3; round += 1) await app!.mind.run(); };
  const records = () => app!.store.createRecords('default-notes', Array.from({ length: 6 }, (_, i) => ({ title: `Note ${i}`, body: 'Text' })));

  test('with background AI off, or without a model, no key is read and nothing is sent', async () => {
    for (const name of PROVIDERS) await store().get(name);
    computer.seen.reads = 0;
    start(SIGNED, { autopilot: true });
    records();
    await day();
    app!.store.setSetting('default.ask.provider', 'openai');
    app!.store.setSetting('default.ask.model', 'gpt-test');
    await day();
    app!.store.setSetting('default.ask.provider', null);
    app!.store.setSetting('mind.ai', 'true');
    await day();
    for (const path of ['/api/keys', '/api/meta', '/api/mind/status']) await call('GET', path);
    expect(computer.seen.reads).toBe(0);
    expect(sent).toEqual([]);
  });

  test('with background AI on, it sends within its own daily limit only', async () => {
    await store().get('openai');
    start();
    records();
    app!.store.setSetting('default.ask.provider', 'openai');
    app!.store.setSetting('default.ask.model', 'gpt-test');
    app!.mind.configure({ ai: true, aiDaily: 1 });
    await day();
    expect(sent).toEqual([keys.openai!]);
    const { ai } = await call<MindStatus>('GET', '/api/mind/status');
    expect(ai.usedToday).toBe(1);
    expect(ai.state).not.toBe('needs_key');
  });
});

describe('asks again', () => {
  test('when the signing identity changed, without a window until the person allows it', async () => {
    await store().get('openai');
    const next = store(OTHER);
    expect(next.background.state('openai')).toBe('ask');
    expect(await code(quietly(next))).toBe('key_waiting');
    expect(computer.seen.windows).toEqual([]);
    await next.get('openai');
    expect(computer.seen.windows).toEqual(['entry']);
    expect(await quietly(store(OTHER))).toBe(keys.openai!);
    // Back at the first one: the choice named the other program last.
    expect(await code(quietly(store()))).toBe('key_waiting');
  });

  test('when the key was replaced, here or by a command', async () => {
    await store().get('openai');
    await store().set('openai', canaryKey());
    const next = store();
    computer.seen.reads = 0;
    expect(waitsForKey(next, 'openai')).toBe(true);
    expect(await code(quietly(next))).toBe('key_waiting');
    expect(computer.seen.reads).toBe(0);
  });

  test('when the key was removed, and a later key under the same name is another one', async () => {
    await store().get('openai');
    await store().delete('openai');
    expect(await quietly(store())).toBeNull();
    expect(store().background.state('openai')).toBeNull();
    await store().set('openai', canaryKey());
    expect(await code(quietly(store()))).toBe('key_waiting');
  });

  test('when the entry was deleted in the keychain, without saying that the key was removed', async () => {
    await store().get('openai');
    computer.entries.clear();
    const next = store();
    expect(await code(quietly(next))).toBe('key_waiting');
    expect(next.background.state('openai')).toBe('ask');
  });

  test('when macOS refuses: no window, asked once, then the choice is forgotten', async () => {
    computer.state.answer = 'once';
    for (const entry of computer.entries.values()) entry.trusted = [];
    await store().get('openai');
    expect(computer.seen.windows).toEqual(['entry']);
    const next = store();
    computer.seen.reads = 0;
    expect(waitsForKey(next, 'openai')).toBe(false);
    for (let i = 0; i < 3; i += 1) expect(await code(quietly(next))).toBe('key_waiting');
    expect(computer.seen).toMatchObject({ windows: ['entry'], reads: 1 });
    expect(next.background.state('openai')).toBe('ask');
    expect(waitsForKey(next, 'openai')).toBe(true);
  });

  test('when the folder was moved', async () => {
    const before = join(home, 'before');
    mkdirSync(before, { mode: 0o700 });
    await store(SIGNED, before).set('openai', canaryKey());
    await store(SIGNED, before).get('openai');
    renameSync(before, join(home, 'after'));
    expect(await code(quietly(store(SIGNED, join(home, 'after'))))).toBe('key_waiting');
  });
});

describe('a locked keychain', () => {
  test('background work raises no window, starts nothing, keeps the choice and goes on once it is open', async () => {
    await store().get('openai');
    let now = 1_000_000;
    const run = store();
    Object.assign(run.background, { now: () => now });
    computer.state.locked = true;
    expect(await code(quietly(run))).toBe('key_waiting');
    expect(waitsForKey(run, 'openai')).toBe(true);
    now += 61_000;
    expect(waitsForKey(run, 'openai')).toBe(true);
    expect(run.background.state('openai')).toBe('allowed');
    computer.state.locked = false;
    now += 61_000;
    expect(waitsForKey(run, 'openai')).toBe(false);
    expect(await quietly(run)).toBe(keys.openai!);
    expect(computer.seen).toMatchObject({ windows: [], unlockStarts: 0 });
  });

  test('locked after the key of a person was read, and between the check and the read: still no window', async () => {
    await store().get('openai');
    await store().get('google');
    const run = store();
    await run.get('google');
    computer.state.now += 11_000;
    let release = () => {};
    computer.state.hold = new Promise((resolve) => { release = resolve; });
    const reading = code(quietly(run));
    await Bun.sleep(5);
    computer.state.locked = true;
    release();
    expect(await reading).toBe('key_waiting');
    expect(run.background.state('openai')).toBe('allowed');
    expect(computer.seen).toMatchObject({ windows: [], unlockStarts: 0 });
  });

  test('a person gets the unlock window from one short start of Lumen, also for several requests', async () => {
    const run = store();
    computer.state.locked = true;
    expect(await Promise.all([run.get('openai'), run.get('google')])).toEqual([keys.openai!, keys.google!]);
    expect(computer.seen).toMatchObject({ windows: [], unlockStarts: 1 });
  });

  test('a person who closes it is told about the keychain, and no choice is lost', async () => {
    await store().get('openai');
    const run = store();
    Object.assign(computer.state, { locked: true, unlocks: false });
    expect(await code(run.get('openai'))).toBe('keychain_unavailable');
    expect(run.background.state('openai')).toBe('allowed');
    // One window, not a second one from the service itself. The next request asks again.
    expect(computer.seen).toMatchObject({ windows: [], unlockStarts: 1, reads: 1 });
    computer.state.unlocks = true;
    expect(await run.get('openai')).toBe(keys.openai!);
    expect(computer.seen).toMatchObject({ windows: [], unlockStarts: 2 });
  });

  test('a window nobody answers ends with the short start of Lumen: every request ends, and nothing stays busy', async () => {
    await store().get('anthropic');
    const run = store();
    Object.assign(computer.state, { locked: true, unlocks: 'never' });
    const both = Promise.all([code(run.get('openai')), code(run.set('google', canaryKey()))]);
    expect(await Promise.race([both, Bun.sleep(2_000).then(() => 'still waiting')])).toEqual(['keychain_unavailable', 'key_not_saved']);
    expect(computer.seen.windows).toEqual([]);
    computer.state.locked = false;
    expect(await quietly(run, 'anthropic')).toBe(keys.anthropic!);
  });

  test('locked again right after it was unlocked: the service shows no window of its own', async () => {
    const program = computer.program(SIGNED);
    program.calls.unlock = async () => true;
    computer.state.locked = true;
    expect(await code(new SecretStore(home, program.quiet).get('openai'))).toBe('keychain_unavailable');
    expect(computer.seen).toMatchObject({ windows: [], reads: 0 });
  });

  test('not unlocked, and macOS no longer says whether it is locked: the request ends there', async () => {
    const program = computer.program(SIGNED);
    let looks = 0;
    program.calls.locked = () => (looks++ ? null : true);
    Object.assign(computer.state, { locked: true, unlocks: false });
    expect(await code(new SecretStore(home, program.quiet).get('openai'))).toBe('keychain_unavailable');
    expect(computer.seen).toMatchObject({ windows: [], unlockStarts: 1, reads: 0 });
  });

  test('locked just before a quiet read, soon after a person used the keychain: no window', async () => {
    await store().get('openai');
    const run = store();
    await run.get('google');
    computer.state.before = () => { computer.state.locked = true; };
    computer.seen.reads = 0;
    for (const [later, reads] of [[0, 0], [6_000, 0], [5_000, 1]] as const) {
      computer.state.now += later;
      expect(await code(quietly(run))).toBe('key_waiting');
      expect(computer.seen).toMatchObject({ windows: [], reads });
    }
    expect(run.background.state('openai')).toBe('allowed');
  });
});

describe('the windows of the process', () => {
  test('are on only while a person waits, and no quiet read runs then', async () => {
    const { quiet, system, windowsOn } = computer.program(SIGNED);
    await system.set({ service: 's', name: 'a', value: 'value' });
    let release = () => {};
    computer.state.hold = new Promise((resolve) => { release = resolve; });
    const person = quiet.get({ service: 's', name: 'a' });
    await Bun.sleep(5);
    expect(windowsOn()).toBe(true);
    expect(await quiet.quiet({ service: 's', name: 'a' })).toEqual({ waits: 'busy' });
    release();
    await person;
    expect(windowsOn()).toBe(false);
  });

  test('a person who comes during a quiet read waits for it', async () => {
    await store().get('openai');
    const program = computer.program(SIGNED);
    const run = new SecretStore(home, program.quiet);
    let release = () => {};
    computer.state.hold = new Promise((resolve) => { release = resolve; });
    const reading = quietly(run);
    await Bun.sleep(5);
    const person = run.get('google');
    await Bun.sleep(5);
    expect(program.windowsOn()).toBe(false);
    release();
    expect(await Promise.all([reading, person])).toEqual([keys.openai!, keys.google!]);
  });

  test('when macOS does not confirm that they are off, nothing is read for background work, also later', async () => {
    await store().get('openai');
    computer.state.confirms = false;
    const run = store();
    computer.seen.reads = 0;
    expect(await code(quietly(run))).toBe('key_waiting');
    computer.state.confirms = true;
    Object.assign(run.background, { now: () => Date.now() + 120_000 });
    expect(await code(quietly(run))).toBe('key_waiting');
    expect(computer.seen.reads).toBe(0);
  });

  test('a keychain that fails in another way is asked again later, and the choice stays', async () => {
    await store().get('openai');
    const run = store();
    computer.state.broken = true;
    expect(await code(quietly(run))).toBe('key_waiting');
    expect(waitsForKey(run, 'openai')).toBe(true);
    expect(run.background.state('openai')).toBe('allowed');
  });

  test('the clean-up of deleted projects raises none either', async () => {
    const run = store();
    computer.state.locked = true;
    expect(await code(withoutWindows(() => run.deleteStored('openai')))).toBe('keychain_unavailable');
    expect(computer.seen).toMatchObject({ windows: [], unlockStarts: 0 });
    computer.state.locked = false;
    await withoutWindows(() => run.deleteStored('openai'));
    expect(computer.entries.size).toBe(PROVIDERS.length - 1);
  });
});

describe('ended by the person', () => {
  test('background work stops at once, a chat does not bring it back, and Allow key does', async () => {
    start();
    await call('POST', '/api/keys/openai/allow');
    await call('POST', '/api/keys/google/allow');
    await call('DELETE', '/api/keys/openai/allow');
    expect(await background()).toBe('withdrawn');
    expect(await background('google')).toBe('allowed');
    expect(waitsForKey(app!.secrets, 'openai')).toBe(true);
    expect(await code(ask({ background: true }))).toBe('key_waiting');
    expect(await code(ask())).toBe('done');
    expect(await background()).toBe('withdrawn');

    start();
    expect(await code(ask())).toBe('done');
    expect(await code(ask({ background: true }))).toBe('key_waiting');
    await call('PUT', '/api/keys/openai', { value: canaryKey() });
    await ask();
    expect(await background()).toBe('withdrawn');
    await call('POST', '/api/keys/openai/allow');
    expect(await code(quietly(store()))).toBe('done');
  });

  test('also while a quiet read is on its way', async () => {
    await store().get('openai');
    const run = store();
    let release = () => {};
    computer.state.hold = new Promise((resolve) => { release = resolve; });
    const reading = code(quietly(run));
    await Bun.sleep(5);
    run.background.withdraw('openai');
    release();
    expect(await reading).toBe('key_waiting');
    expect(run.accessOf('openai')).toBe('unread');
  });

  test('also when the key was read and the request is about to leave', async () => {
    await store().get('openai');
    start();
    const still = () => app!.secrets.background.withdraw('openai');
    expect(await code(ask({ background: true, still }))).toBe('key_waiting');
    // What the person started goes on.
    expect(sent).toEqual([]);
    expect(await code(ask({ still }))).toBe('done');
    expect(await code(ask({ background: true, asks: true, still }))).toBe('done');
    expect(sent.length).toBe(2);
  });

  test('also for the texts of the cloud index', async () => {
    await store().get('google');
    start();
    const embed = (use: 'person' | 'background') => embedCloud(cloudConfig('google', 'gemini-embedding-001')!, ['text'], 'record', {
      key: (name, how) => app!.secrets.get(name, how),
      current: (name, value, how) => { app!.secrets.background.withdraw('google'); return app!.secrets.isCurrent(name, value, how); },
      has: async () => true, budget: async () => ({ monthly: null, currency: 'USD', quote: null, spent: 0, uncounted: 0 }), fetch: provider as AppOptions['fetch'],
    }, () => {}, undefined, () => {}, 5_000, use);
    expect(await code(embed('background'))).toBe('key_waiting');
    expect(sent).toEqual([]);
    await code(embed('person'));
    expect(sent.length).toBe(1);
  });

  test('also for a key that is removed and saved again', async () => {
    start();
    await call('POST', '/api/keys/openai/allow');
    await call('DELETE', '/api/keys/openai/allow');
    await app!.secrets.delete('openai');
    await app!.secrets.set('openai', canaryKey());
    await app!.secrets.get('openai');
    for (const run of [app!.secrets, store()]) expect(await code(quietly(run))).toBe('key_waiting');
  });

  test('says so when it could not be written down', async () => {
    start();
    await call('POST', '/api/keys/openai/allow');
    chmodSync(home, 0o500);
    const answer = await code(call('DELETE', '/api/keys/openai/allow'));
    chmodSync(home, 0o700);
    expect(answer).not.toBe('done');
    expect(await background()).toBe('allowed');
  });

  test('takes only the name of a provider', async () => {
    start();
    expect(await code(call('DELETE', '/api/keys/__proto__/allow'))).toBe('unknown_provider');
    expect(await code(call('DELETE', '/api/keys/openai.abcd1234/allow'))).toBe('unknown_provider');
  });
});

describe('a choice file that Lumen did not write allows nothing', () => {
  /** Nothing is read by itself, and no chat brings that back unless `asks`. */
  const refuses = async (asks = false) => {
    const run = store();
    expect(await code(quietly(run))).toBe('key_waiting');
    expect(run.background.state('openai')).toBe(asks ? 'ask' : 'withdrawn');
    expect(run.accessOf('openai')).toBe('unread');
    await run.get('openai');
    expect(await code(quietly(store()))).toBe(asks ? 'done' : 'key_waiting');
  };
  beforeEach(async () => { await store().get('openai'); });

  test('missing', async () => { rmSync(file()); await refuses(true); });
  for (const [what, text] of Object.entries({
    'cut off': '{"allowed":{', empty: '', 'another shape': '[]', 'a yes in words': '{"allowed":{"openai":true},"withdrawn":[]}',
    'one field more': '{"allowed":{},"withdrawn":[],"all":true}', 'no list of ended ones': '{"allowed":{}}',
  })) test(what, async () => { writeFileSync(file(), text); await refuses(); });

  test('readable or writable by others', async () => { chmodSync(file(), 0o644); await refuses(); });
  test('a link to another file', async () => {
    renameSync(file(), join(home, 'elsewhere.json'));
    symlinkSync(join(home, 'elsewhere.json'), file());
    await refuses();
  });

  test('written by another program: right names, but no seal made with the key', async () => {
    const choices = saved();
    choices.allowed.openai!.seal = 'c'.repeat(64);
    writeFileSync(file(), JSON.stringify(choices));
    await refuses(true);
  });

  test('a list in place of a word: refused, and the keychain is not asked', async () => {
    for (const field of ['seal', 'identity', 'account'] as const) {
      await store().get('openai');
      const choices = saved();
      Object.assign(choices.allowed.openai!, { [field]: [choices.allowed.openai![field]] });
      writeFileSync(file(), JSON.stringify(choices));
      const run = store();
      computer.seen.reads = 0;
      for (let round = 0; round < 3; round += 1) expect(await code(quietly(run))).toBe('key_waiting');
      expect(computer.seen.reads).toBe(0);
      expect(run.background.state('openai')).toBe('withdrawn');
      rmSync(file());
    }
  });

  test('names that every object has', async () => {
    const entry = saved().allowed.openai!;
    for (const name of ['__proto__', 'constructor']) {
      writeFileSync(file(), `{"allowed":{"${name}":${JSON.stringify(name === '__proto__' ? { openai: entry } : entry)}},"withdrawn":[]}`);
      expect(await code(quietly(store()))).toBe('key_waiting');
    }
  });

  test('an earlier file, after the key was replaced', async () => {
    const before = readFileSync(file());
    await store().set('openai', canaryKey());
    writeFileSync(file(), before);
    expect(await code(quietly(store()))).toBe('key_waiting');
  });

  test('the seal of one key, entry or identity does not fit another', async () => {
    await store().get('google');
    const choices = saved();
    choices.allowed.openai!.seal = choices.allowed.google!.seal;
    writeFileSync(file(), JSON.stringify(choices));
    expect(await code(quietly(store()))).toBe('key_waiting');
    for (const entry of computer.entries.values()) entry.trusted.push(OTHER);
    const again = saved();
    again.allowed.google!.identity = OTHER;
    writeFileSync(file(), JSON.stringify(again));
    expect(await code(quietly(store(OTHER), 'google'))).toBe('key_waiting');
    expect(computer.seen.windows).toEqual([]);
  });

  test('Allow key repairs it for that provider alone', async () => {
    writeFileSync(file(), 'damaged');
    start();
    await call('POST', '/api/keys/openai/allow');
    expect(await background()).toBe('allowed');
    expect(await background('google')).toBe('withdrawn');
  });
});

describe('several keys, providers and projects', () => {
  test('each provider and each key of one is allowed for itself', async () => {
    start();
    await call('POST', '/api/keys/openai/allow');
    const work = canaryKey();
    const added = await call<{ id: string }>('POST', '/api/keys/openai/slots', { label: 'Work', value: work });
    await call('PUT', '/api/keys/openai/active', { slot: added.id });
    let next = store();
    for (const name of PROVIDERS) expect(await code(quietly(next, name))).toBe('key_waiting');
    await next.get('openai');
    next = store();
    expect(await quietly(next)).toBe(work);
    await call('PUT', '/api/keys/openai/active', { slot: 'default' });
    expect(await quietly(store())).toBe(keys.openai!);
    for (const name of PROVIDERS.slice(1)) {
      await store().get(name);
      expect(await quietly(store(), name)).toBe(keys[name]!);
    }
  });

  test('each folder keeps the choice for its own keys', async () => {
    const project = join(home, 'project');
    mkdirSync(project, { mode: 0o700 });
    const own = canaryKey();
    await store(SIGNED, project).set('openai', own);
    await store().get('openai');
    expect(await code(quietly(store(SIGNED, project)))).toBe('key_waiting');
    writeFileSync(join(project, 'key-allowed.json'), readFileSync(file()), { mode: 0o600 });
    expect(await code(quietly(store(SIGNED, project)))).toBe('key_waiting');
    await store(SIGNED, project).get('openai');
    expect(await quietly(store(SIGNED, project))).toBe(own);
    expect(await quietly(store())).toBe(keys.openai!);
  });
});

test('a build without a fixed signature, a command and the MCP server neither read nor write a choice', async () => {
  await store().get('openai');
  const before = readFileSync(file(), 'utf8');
  const plain = computer.program(SIGNED).system;
  for (const run of [new SecretStore(home, plain), new SecretStore(home, plain, undefined, undefined, new KeyReads(true))]) {
    expect(run.background.state('openai')).toBeNull();
    expect(waitsForKey(run, 'openai')).toBe(true);
    expect(await code(quietly(run))).toBe('key_waiting');
    await run.get('openai');
    await run.get('google');
    // In this run it goes on, as before.
    expect(waitsForKey(run, 'openai')).toBe(false);
    expect(await quietly(run)).toBe(keys.openai!);
    expect(() => run.background.withdraw('openai')).toThrow();
  }
  expect(readFileSync(file(), 'utf8')).toBe(before);
  const memory = new SecretStore(temporary.home, memoryKeychain());
  expect(memory.background.state('openai')).toBeNull();
});
