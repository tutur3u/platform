// macOS may show a password prompt for every read of a saved key, so Lumen reads a key only
// when a request to its provider is about to be sent, once per run, and never for background
// work. The keychain here is a stand-in that counts reads; no real one is touched.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type AppOptions, openApp } from '../src/app';
import { LumenError } from '../src/errors';
import type { MindStatus } from '../src/mind/types';
import { ASKING_MS, KeyReads } from '../src/secrets/key-reads';
import { keyAccess, waitsForKey } from '../src/secrets/key-use';
import { SIGNED_BUILD_NOTICE, SignedNotice } from '../src/secrets/signed-notice';
import { type Keychain, SecretStore } from '../src/secrets/store';
import { dispatch } from '../src/server/router';
import { canaryKey, keychainAccount, temporaryHome } from './helpers';

const PROVIDERS = ['openai', 'anthropic', 'google', 'tuturuuu-ai'];

/** A keychain that counts reads and answers each one as the person would. */
function promptingKeychain() {
  const entries = new Map<string, string>();
  const reads: string[] = [];
  const state = { answer: 'allow' as 'allow' | 'deny' | 'wait' | 'broken', deletes: 0, refuseDelete: false };
  let release = () => {};
  let held = new Promise<void>((resolve) => { release = resolve; });
  const refusal = (value?: string) => Object.assign(new Error(`User canceled ${value}`), { code: 'ERR_SECRETS_USER_CANCELED' });
  const keychain: Keychain = {
    get: async ({ name }) => {
      reads.push(name);
      const value = entries.get(name);
      if (state.answer === 'wait') await held;
      if (state.answer === 'deny') throw refusal(value);
      if (state.answer === 'broken') throw new Error(`platform error ${value}`);
      return value ?? null;
    },
    set: async ({ name, value }) => void entries.set(name, value),
    delete: async ({ name }) => {
      state.deletes += 1;
      if (state.refuseDelete) throw refusal();
      return entries.delete(name);
    },
  };
  return {
    keychain, entries, reads, state,
    /** Answers the prompts that are open. */
    answer(how: 'allow' | 'deny') { state.answer = how; release(); held = new Promise((resolve) => { release = resolve; }); },
    readsOf: (name: string) => reads.filter((account) => account.includes(`:${name}:`)).length,
  };
}

let temporary: ReturnType<typeof temporaryHome>;
let system: ReturnType<typeof promptingKeychain>;
let keys: Record<string, string>;
let sent: { url: string; key: string | null }[];
let app: ReturnType<typeof openApp> | undefined;

/** Answers any OpenAI request and notes which key came with it. */
const provider = async (input: Request | string | URL, init?: RequestInit) => {
  const request = new Request(input, init);
  sent.push({ url: request.url, key: request.headers.get('authorization')?.replace('Bearer ', '') ?? null });
  return Response.json({
    id: 'resp_1', created_at: 1, model: 'm',
    output: [{ type: 'message', id: 'msg_1', role: 'assistant', content: [{ type: 'output_text', text: 'Hello there', annotations: [] }] }],
    usage: { input_tokens: 1, output_tokens: 1 },
  });
};

/** A new run of Lumen on the same data folder: whatever the last run had in memory is gone. */
function start(options: AppOptions = {}) {
  app?.close();
  app = openApp(temporary.home, {
    keychain: system.keychain, logsPath: ':memory:', fetch: provider as AppOptions['fetch'],
    localFetch: async () => { throw new Error('no local server'); }, ...options,
  });
  return app;
}

beforeEach(async () => {
  temporary = temporaryHome();
  system = promptingKeychain();
  sent = [];
  keys = {};
  const first = new SecretStore(temporary.home, system.keychain);
  for (const name of PROVIDERS) { keys[name] = canaryKey(); await first.set(name, keys[name]); }
  system.reads.length = 0;
  start();
});
afterEach(() => { app?.close(); app = undefined; temporary.cleanup(); });

const call = <T>(method: string, path: string, body?: unknown) => dispatch(app!.routes, new Request(`http://localhost${path}`, {
  method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
})) as Promise<T>;
const ask = (extra: object = {}) => app!.generation.workspaceText({ provider: 'openai', model: 'gpt-test', operation: 'ask', system: 's', prompt: 'p', ...extra });
const code = (work: Promise<unknown>) => work.then(() => 'done', (error) => (error instanceof LumenError ? error.code : String(error)));
const until = async (check: () => boolean) => { for (let i = 0; i < 200 && !check(); i += 1) await Bun.sleep(10); expect(check()).toBe(true); };
type Status = Awaited<ReturnType<SecretStore['status']>> & { notice: boolean };
const accessOf = async (name: string) => (await call<Status>('GET', '/api/keys')).providers.find((item) => item.name === name)?.access;
const other = () => new SecretStore(temporary.home, system.keychain);
/** Background AI on, with the provider whose key is saved. */
function backgroundOn() {
  app!.store.createRecords('default-notes', Array.from({ length: 6 }, (_, i) => ({ title: `Note ${i}`, body: 'Text' })));
  app!.store.setSetting('default.ask.provider', 'openai');
  app!.store.setSetting('default.ask.model', 'gpt-test');
  app!.mind.configure({ ai: true });
}
const pass = (force = false) => app!.mind.run(force);
const aiState = async () => (await call<MindStatus>('GET', '/api/mind/status')).ai;

describe('what reads no key', () => {
  test('starting and every page with 4 saved keys cause 0 reads', async () => {
    const { record, thread } = { record: app!.store.createRecords('default-notes', [{ title: 'A', body: 'B' }])[0]!, thread: await call<{ id: string }>('POST', '/api/chat', {}) };
    start({ autopilot: true });
    let answered = 0;
    for (let round = 0; round < 2; round += 1) {
      for (const route of app!.routes.filter(({ method }) => method === 'GET')) {
        const id = route.path.startsWith('/api/chat') ? thread.id : route.path.startsWith('/api/collections') ? 'default-notes' : record.id;
        const path = route.path.replace(/:\w+/g, id);
        // Some need a query or an id of another kind. They are asked all the same.
        answered += await Promise.race([call('GET', path).then(() => 1, () => 0), Bun.sleep(3_000).then(() => 0)]);
      }
    }
    expect(answered).toBeGreaterThan(60);
    const status = await call<Status>('GET', '/api/keys');
    expect(status.keys.filter(({ set }) => set).map(({ name }) => name).sort()).toEqual([...PROVIDERS].sort());
    const meta = await call<{ providers: { id: string; ready: boolean; checking: boolean }[] }>('GET', '/api/meta');
    for (const name of PROVIDERS) expect(meta.providers.find(({ id }) => id === name)).toMatchObject({ ready: true, checking: false });
    expect(system.reads).toEqual([]);
    expect(sent).toEqual([]);
  }, 60_000);

  test('a key that is only chosen, labeled or added is not read', async () => {
    const added = await call<{ id: string }>('POST', '/api/keys/openai/slots', { label: 'Work', value: canaryKey() });
    await call('PUT', '/api/keys/openai/active', { slot: added.id });
    await call('PUT', '/api/keys/openai/active', { slot: 'default' });
    expect(system.reads).toEqual([]);
  });
});

describe('one read per key and run', () => {
  test('ten requests at once to one provider cause 1 read, and later ones none', async () => {
    system.state.answer = 'wait';
    const running = Array.from({ length: 10 }, () => code(ask()));
    const direct = Array.from({ length: 10 }, () => app!.secrets.get('openai'));
    await until(() => system.reads.length > 0);
    await Bun.sleep(50);
    expect(system.reads).toHaveLength(1);
    expect(await accessOf('openai')).toBe('reading');
    expect(sent).toEqual([]);
    system.answer('allow');
    expect(new Set(await Promise.all(direct))).toEqual(new Set([keys.openai!]));
    // Lumen writes one answer at a time, so the others may be told that it is busy.
    const outcomes = await Promise.all(running);
    expect(outcomes).toContain('done');
    expect(outcomes.filter((item) => item !== 'done' && item !== 'generation_busy')).toEqual([]);
    expect(await code(ask())).toBe('done');
    expect(system.reads).toHaveLength(1);
    expect(system.readsOf('google')).toBe(0);
    expect(new Set(sent.map(({ key }) => key))).toEqual(new Set([keys.openai!]));
  });

  test('requests that share a read share its refusal', async () => {
    system.state.answer = 'wait';
    const running = [code(ask()), code(ask()), code(app!.secrets.get('openai'))];
    await until(() => system.reads.length > 0);
    system.answer('deny');
    expect(await Promise.all(running)).toEqual(['key_denied', 'key_denied', 'key_denied']);
    expect(system.reads).toHaveLength(1);
    expect(sent).toEqual([]);
  });

  test('a prompt that stays open longer than the usual bound is waited for', async () => {
    start({ readiness: { readinessMs: 50 } });
    system.state.answer = 'wait';
    const running = code(ask());
    await Bun.sleep(700);
    expect(sent).toEqual([]);
    system.answer('allow');
    expect(await running).toBe('done');
    expect(system.reads).toHaveLength(1);
  });

  test('a request cancelled while the prompt is open sends nothing', async () => {
    system.state.answer = 'wait';
    const stop = new AbortController();
    const running = code(app!.generation.workspaceText({ provider: 'openai', model: 'gpt-test', operation: 'ask', system: 's', prompt: 'p' }, stop.signal));
    await until(() => system.reads.length > 0);
    stop.abort();
    expect(await running).not.toBe('done');
    system.answer('allow');
    await Bun.sleep(20);
    expect(sent).toEqual([]);
  });
});

describe('the message that the system is asking', () => {
  let clock: number;
  beforeEach(() => { clock = 0; start({ keyReads: new KeyReads(false, () => clock) }); });

  test('does not come for a read that ends quickly, nor after it', async () => {
    system.state.answer = 'wait';
    const running = code(ask());
    await until(() => system.reads.length > 0);
    clock = ASKING_MS - 1;
    expect(await accessOf('openai')).toBe('reading');
    system.answer('allow');
    expect(await running).toBe('done');
    clock = ASKING_MS * 10;
    expect(await accessOf('openai')).toBe('read');
  });

  test('comes once a read has waited, for that provider alone, and goes when it ends', async () => {
    system.state.answer = 'wait';
    const running = code(ask());
    await until(() => system.reads.length > 0);
    clock = ASKING_MS;
    expect([await accessOf('openai'), await accessOf('google')]).toEqual(['asking', 'unread']);
    // Another request shares the read, so it does not start the wait again.
    const second = app!.secrets.get('openai');
    expect(await accessOf('openai')).toBe('asking');
    expect(waitsForKey(app!.secrets, 'openai')).toBe(true);
    system.answer('allow');
    expect([await running, await second]).toEqual(['done', keys.openai!]);
    expect(await accessOf('openai')).toBe('read');
    expect(system.reads).toHaveLength(1);
  });

  test('a refusal shows at once, before or after that, and Try again begins a new wait', async () => {
    system.state.answer = 'deny';
    expect(await code(ask())).toBe('key_denied');
    expect(await accessOf('openai')).toBe('denied');
    system.state.answer = 'wait';
    const again = code(call('POST', '/api/keys/openai/allow'));
    await until(() => system.reads.length > 1);
    expect(await accessOf('openai')).toBe('reading');
    clock = ASKING_MS;
    expect(await accessOf('openai')).toBe('asking');
    system.answer('deny');
    expect(await again).toBe('key_denied');
    expect(await accessOf('openai')).toBe('denied');
  });

  test('a run of its own counts real time', async () => {
    start();
    system.state.answer = 'wait';
    const began = performance.now();
    const running = code(ask());
    await until(() => system.reads.length > 0);
    expect(await accessOf('openai')).toBe('reading');
    while (await accessOf('openai') === 'reading' && performance.now() - began < 10_000) await Bun.sleep(20);
    expect(await accessOf('openai')).toBe('asking');
    expect(performance.now() - began).toBeGreaterThanOrEqual(ASKING_MS);
    system.answer('allow');
    expect(await running).toBe('done');
  });
});

describe('after Deny', () => {
  test('background work reads nothing more, says why it waits, and counts no request', async () => {
    backgroundOn();
    system.state.answer = 'deny';
    expect(await code(ask())).toBe('key_denied');
    expect(system.reads).toHaveLength(1);
    for (let round = 0; round < 4; round += 1) await pass();
    expect(await code(ask({ background: true }))).toBe('key_waiting');
    expect(system.reads).toHaveLength(1);
    expect(sent).toEqual([]);
    expect(await aiState()).toMatchObject({ state: 'needs_key', provider: 'openai', usedToday: 0, lastError: null });
    expect(await accessOf('openai')).toBe('denied');
    // Status checks and pages do not ask again either.
    await call('GET', '/api/meta');
    await call('GET', '/api/keys');
    expect(system.reads).toHaveLength(1);
  });

  test('only the next deliberate use or Try again asks once more', async () => {
    system.state.answer = 'deny';
    expect(await code(ask())).toBe('key_denied');
    expect(await code(call('POST', '/api/keys/openai/allow'))).toBe('key_denied');
    expect(system.reads).toHaveLength(2);
    system.state.answer = 'allow';
    expect(await call<unknown>('POST', '/api/keys/openai/allow')).toEqual({ ok: true });
    expect(system.reads).toHaveLength(3);
    expect(await accessOf('openai')).toBe('read');
    expect(sent).toEqual([]);
    expect(await code(ask())).toBe('done');
    expect(system.reads).toHaveLength(3);
  });

  test('a keychain that fails is not asked again by background work', async () => {
    backgroundOn();
    system.state.answer = 'broken';
    expect(await code(ask())).toBe('keychain_unavailable');
    await pass();
    expect(system.reads).toHaveLength(1);
    expect(await call<Status>('GET', '/api/keys')).toMatchObject({ available: false });
  });

  test('Try again takes only the name of a provider', async () => {
    expect(await code(call('POST', '/api/keys/openai.abcd1234/allow'))).toBe('unknown_provider');
    expect(await code(call('POST', '/api/keys/__proto__/allow'))).toBe('unknown_provider');
    await call('DELETE', '/api/keys/openai');
    expect(await code(call('POST', '/api/keys/openai/allow'))).toBe('key_missing');
    expect(system.reads).toEqual([]);
  });
});

describe('background work', () => {
  test('waits for a key nobody used in this run, and goes on once it was read', async () => {
    backgroundOn();
    await pass();
    expect(system.reads).toEqual([]);
    expect(await aiState()).toMatchObject({ state: 'needs_key', provider: 'openai' });
    expect(waitsForKey(app!.secrets, 'openai')).toBe(true);
    await call('POST', '/api/keys/openai/allow');
    expect(await aiState()).toMatchObject({ state: 'ready' });
    await pass();
    expect(sent.length).toBeGreaterThan(0);
    expect(system.reads).toHaveLength(1);
  });

  test('a pass the person starts may ask, and a refusal is not counted as a request', async () => {
    backgroundOn();
    system.state.answer = 'deny';
    await pass(true);
    expect(system.reads).toHaveLength(1);
    expect(await aiState()).toMatchObject({ state: 'needs_key', usedToday: 0, lastError: null });
    expect((await call<{ events: { kind: string }[] }>('GET', '/api/mind/timeline')).events.filter(({ kind }) => kind === 'error')).toEqual([]);
  });

  test('never finishes a removal that is waiting, because that could ask as well', async () => {
    backgroundOn();
    system.state.refuseDelete = true;
    await code(app!.secrets.delete('openai'));
    const deletes = system.state.deletes;
    await pass();
    expect(await code(ask({ background: true }))).toBe('key_removal_pending');
    expect(system.state.deletes).toBe(deletes);
    expect(system.reads).toEqual([]);
    expect(sent).toEqual([]);
  });
});

describe('a key replaced or removed', () => {
  test('is read again after a replacement, and the old value is never sent', async () => {
    await ask();
    const next = canaryKey();
    await call('PUT', '/api/keys/openai', { value: next });
    expect(await accessOf('openai')).toBe('unread');
    await ask();
    expect(sent.map(({ key }) => key)).toEqual([keys.openai!, next]);
    expect(system.reads).toHaveLength(2);
  });

  test('also when another process replaced it', async () => {
    await ask();
    const next = canaryKey();
    await other().set('openai', next);
    expect(keyAccess(app!.secrets, 'openai')).toBe('unread');
    expect(app!.secrets.isCurrent('openai', keys.openai!)).toBe(false);
    await ask();
    expect(sent.at(-1)?.key).toBe(next);
  });

  test('while the prompt is open: the new value is read and the old one is not sent', async () => {
    system.state.answer = 'wait';
    const running = code(ask());
    await until(() => system.reads.length > 0);
    const next = canaryKey();
    await other().set('openai', next);
    system.answer('allow');
    expect(await running).toBe('done');
    expect(sent.map(({ key }) => key)).toEqual([next]);
  });

  test('a removed key is never sent, whoever removed it', async () => {
    await ask();
    await call('DELETE', '/api/keys/openai');
    expect(await code(ask())).toBe('key_missing');
    await app!.secrets.get('anthropic');
    await other().delete('anthropic');
    expect(await app!.secrets.get('anthropic')).toBeNull();
    expect(app!.secrets.isCurrent('anthropic', keys.anthropic!)).toBe(false);
    expect(sent).toHaveLength(1);
  });

  test('a key removed between getting it and sending it is not sent', async () => {
    const generator = (app!.generation as unknown as { generators: Map<string, { prepareText(model: string): Promise<(input: object) => Promise<string>> }> }).generators.get('openai')!;
    const write = await generator.prepareText('gpt-test');
    await other().delete('openai');
    expect(await code(write({ system: 's', messages: [{ role: 'user', content: 'q' }], signal: new AbortController().signal }))).toBe('key_changed');
    expect(sent).toEqual([]);
  });

  test('the key in use follows the choice, and each is read once', async () => {
    const work = canaryKey();
    const added = await call<{ id: string }>('POST', '/api/keys/openai/slots', { label: 'Work', value: work });
    await call('PUT', '/api/keys/openai/active', { slot: 'default' });
    await ask();
    await call('PUT', '/api/keys/openai/active', { slot: added.id });
    await ask();
    await call('PUT', '/api/keys/openai/active', { slot: 'default' });
    await ask();
    expect(sent.map(({ key }) => key)).toEqual([keys.openai!, work, keys.openai!]);
    expect(system.reads).toHaveLength(2);
  });
});

test('no value in logs, errors, answers, the data folder or a printed store', async () => {
  backgroundOn();
  const seen: string[] = [];
  const note = async (work: Promise<unknown>) => seen.push(await work.then((value) => JSON.stringify(value) ?? '', (error) => `${Bun.inspect(error)} ${JSON.stringify(error)} ${error.stack}`));
  for (const answer of ['deny', 'broken', 'allow'] as const) {
    system.state.answer = answer;
    for (const name of PROVIDERS) await note(call('POST', `/api/keys/${name}/allow`));
    await note(ask());
    await note(call('GET', '/api/keys'));
    await note(call('GET', '/api/meta'));
  }
  await pass(true);
  await note(call('GET', '/api/mind/status'));
  await note(call('GET', '/api/logs'));
  await note(call('GET', '/api/audit'));
  seen.push(Bun.inspect(app!.secrets, { depth: 20 }), JSON.stringify(app!.secrets), Bun.inspect(app!.logger, { depth: 20 }));
  for (const table of app!.db.query("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]) {
    seen.push(JSON.stringify(app!.db.query(`SELECT * FROM "${table.name}"`).all(), (_, value) => (value instanceof Uint8Array ? Buffer.from(value).toString('latin1') : value)));
  }
  for (const entry of readdirSync(temporary.home, { recursive: true, withFileTypes: true })) {
    if (entry.isFile()) seen.push(readFileSync(join(entry.parentPath, entry.name), 'latin1'));
  }
  const all = seen.join('\n');
  for (const value of Object.values(keys)) expect(all.includes(value)).toBe(false);
  expect(system.entries.get(keychainAccount(temporary.home, 'openai'))).toBe(keys.openai);
});

describe('the notice about a change of signature', () => {
  test('is switched off', async () => {
    expect(SIGNED_BUILD_NOTICE).toBe(false);
    expect((await call<Status>('GET', '/api/keys')).notice).toBe(false);
  });

  test('switched on, it is due once, before any read, and only on a Mac with saved keys', async () => {
    const notice = new SignedNotice(app!.secrets, app!.store, true, true);
    expect(notice.pending()).toBe(true);
    expect(new SignedNotice(app!.secrets, app!.store, true, false).pending()).toBe(false);
    notice.seen();
    expect(notice.pending()).toBe(false);
    expect(new SignedNotice(app!.secrets, app!.store, true, true).pending()).toBe(false);
    expect(system.reads).toEqual([]);
  });

  test('a new user never sees it, also after saving a first key', async () => {
    for (const name of PROVIDERS) await app!.secrets.delete(name);
    const notice = new SignedNotice(app!.secrets, app!.store, true, true);
    await app!.secrets.set('openai', canaryKey());
    expect(notice.pending()).toBe(false);
  });
});
