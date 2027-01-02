// A saved key is checked with its own provider only when a person asks, and the same key is never saved twice.
// Synthetic keys, a keychain in memory, and no request leaves this computer.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import { LumenError } from '../src/errors';
import { KEY_ANSWERS } from '../src/llm/key-check';
import type { Fetch } from '../src/net/pinned-fetch';
import { storageName } from '../src/secrets/key-slots';
import { labeledKeys } from '../src/secrets/labeled-keys';
import type { MacKeychain } from '../src/secrets/mac-keychain';
import { QuietKeychain } from '../src/secrets/quiet-keychain';
import { type Keychain, SecretStore } from '../src/secrets/store';
import { dispatch } from '../src/server/router';
import { markUsed } from '../src/web/ours';
import { canaryKey, memoryKeychain, temporaryHome } from './helpers';

let temporary: ReturnType<typeof temporaryHome>;
beforeEach(() => { temporary = temporaryHome(); });
afterEach(() => temporary.cleanup());

const code = (work: Promise<unknown>) => work.then(() => 'none', (error: { code?: string }) => error.code);

describe('checking a key', () => {
  let app: ReturnType<typeof openApp>;
  let sent: { url: string; method: string; redirect?: string; headers: Headers }[];
  let reply: () => Response | Promise<Response>;
  const fetcher: Fetch = async (input, init) => {
    sent.push({ url: String(input), method: init?.method ?? 'GET', redirect: init?.redirect, headers: new Headers(init?.headers) });
    return reply();
  };
  const keychain = () => memoryKeychain();
  beforeEach(() => {
    sent = [];
    reply = () => Response.json({ data: [] });
    app = openApp(temporary.home, { keychain: keychain(), logsPath: ':memory:', fetch: fetcher });
  });
  afterEach(() => app.close());
  const ask = async (path: string, method = 'POST') => {
    try {
      return { status: 200, text: JSON.stringify(await dispatch(app.routes, new Request(`http://localhost${path}`, { method }))) };
    } catch (error) {
      if (!(error instanceof LumenError)) throw error;
      return { status: error.status, text: error.code };
    }
  };
  const check = (provider: string, id: string) => ask(`/api/keys/${provider}/slots/${id}/check`);

  test('it goes to the key’s own provider, uses no model, and only when asked', async () => {
    const places = {
      openai: ['https://api.openai.com/v1/models', 'authorization'],
      anthropic: ['https://api.anthropic.com/v1/models?limit=1', 'x-api-key'],
      google: ['https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', 'x-goog-api-key'],
      'tuturuuu-ai': ['https://ai.tuturuuu.com/v1/models', 'authorization'],
    } as const;
    for (const [provider, [url, header]] of Object.entries(places)) {
      const used = canaryKey();
      const other = canaryKey();
      await labeledKeys.add(app.secrets, provider, 'Used', used);
      const { id } = await labeledKeys.add(app.secrets, provider, 'Other', other);
      expect(sent).toEqual([]);
      // The one that was asked about, also when another one is in use.
      expect(await check(provider, id)).toEqual({ status: 200, text: '{"answer":"accepted"}' });
      // A redirect is refused, so the key goes to no other address.
      expect(sent.map(({ url, method, redirect }) => [url, method, redirect])).toEqual([[url, 'GET', 'error']]);
      expect(sent[0]!.headers.get(header)).toBe(header === 'authorization' ? `Bearer ${other}` : other);
      expect(sent[0]!.url).not.toContain(other);
      sent = [];
    }
  });

  test('each answer of the provider is one fixed word, and nothing else of it is passed on', async () => {
    const value = canaryKey();
    const ids: Record<string, string> = {};
    for (const provider of ['openai', 'anthropic', 'google']) ids[provider] = (await labeledKeys.add(app.secrets, provider, 'Work', value)).id;
    const seen = new Set<string>(['accepted']);
    for (const [provider, status, answer, reason] of [
      ['openai', 401, 'refused'], ['anthropic', 401, 'refused'], ['google', 400, 'refused', 'API_KEY_INVALID'],
      // A 400 is about the key only when Google says so.
      ['google', 400, 'unclear'], ['google', 400, 'unclear', 'FAILED_PRECONDITION'], ['openai', 400, 'unclear', 'API_KEY_INVALID'], ['openai', 403, 'not_allowed'], ['anthropic', 402, 'no_credit'],
      ['openai', 429, 'limited'], ['anthropic', 529, 'service_down'], ['google', 404, 'unclear'],
    ] as const) {
      reply = () => Response.json({ error: { message: `Bad key ${value}`, ...(reason && { details: [{ reason }] }) } }, { status });
      const result = await check(provider, ids[provider]!);
      expect(result).toEqual({ status: 200, text: JSON.stringify({ answer }) });
      seen.add(answer);
    }
    for (const body of ['', 'no JSON', '{"error":null}', `{"error":{"details":[{"reason":"API_KEY_INVALID"}]},"more":"${'x'.repeat(20_000)}"}`]) {
      reply = () => new Response(body, { status: 400 });
      expect((await check('google', ids.google!)).text).toBe('{"answer":"unclear"}');
    }
    const broken = (error: Error) => { reply = () => Promise.reject(error); return check('openai', ids.openai!); };
    expect((await broken(Object.assign(new Error(value), { code: 'ConnectionRefused' }))).text).toBe('{"answer":"no_connection"}');
    expect((await broken(Object.assign(new Error(value), { code: 'ECONNRESET' }))).text).toBe('{"answer":"no_answer"}');
    for (const word of ['no_connection', 'no_answer']) seen.add(word);
    expect([...seen].sort()).toEqual([...KEY_ANSWERS].sort());
    expect(JSON.stringify(app.logger)).not.toContain(value);
  });

  test('a key that is not there, or another provider, sends nothing', async () => {
    const { id } = await labeledKeys.add(app.secrets, 'openai', 'Work', canaryKey());
    expect((await check('openai', 'default')).text).toContain('key_not_set');
    expect((await check('anthropic', id)).text).toContain('unknown_key');
    expect((await check('firecrawl', 'default')).status).toBe(404);
    await labeledKeys.remove(app.secrets, 'openai', id);
    expect((await check('openai', id)).text).toContain('unknown_key');
    expect(sent).toEqual([]);
  });

  test('a project that used the web sends nothing to Tuturuuu, and says why', async () => {
    const { id } = await labeledKeys.add(app.secrets, 'tuturuuu-ai', 'Work', canaryKey());
    markUsed(app.store);
    expect(await check('tuturuuu-ai', id)).toEqual({ status: 409, text: expect.stringContaining('web_ours') });
    expect(sent).toEqual([]);
  });

  test('a project that stays on this computer sends nothing', async () => {
    const { id } = await labeledKeys.add(app.secrets, 'openai', 'Work', canaryKey());
    await dispatch(app.routes, new Request('http://localhost/api/ai-scope', {
      method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ here: true }),
    }));
    expect((await check('openai', id)).text).toContain('project_stays_here');
    expect(sent).toEqual([]);
  });
});

describe('the same key twice', () => {
  test('a key that was deleted outside of Lumen can be saved again', async () => {
    const keychain = memoryKeychain();
    const secrets = new SecretStore(temporary.home, keychain);
    const value = canaryKey();
    const { id } = await labeledKeys.add(secrets, 'openai', 'Work', value);
    keychain.entries.clear();
    expect(await secrets.getStored(storageName('openai', id))).toBeNull();
    await labeledKeys.add(secrets, 'openai', 'Again', value);
    expect([...keychain.entries.values()]).toEqual([value]);
  });

  const labels = async (secrets: SecretStore) => (await secrets.status()).providers.find(({ name }) => name === 'openai')!.slots.map(({ label }) => label);

  test('it is refused under another name, and adds no entry', async () => {
    const keychain = memoryKeychain();
    const secrets = new SecretStore(temporary.home, keychain);
    const value = canaryKey();
    await labeledKeys.add(secrets, 'openai', 'Work', value);
    const entries = [...keychain.entries];
    expect(await code(labeledKeys.add(secrets, 'openai', 'Again', ` ${value}\n`))).toBe('key_already_saved');
    expect(await labels(secrets)).toEqual(['', 'Work']);
    expect([...keychain.entries]).toEqual(entries);
    // Another service may have the same one, and another key is saved as ever.
    await labeledKeys.add(secrets, 'anthropic', 'Work', value);
    const { id } = await labeledKeys.add(secrets, 'openai', 'Second', canaryKey());
    expect(await code(labeledKeys.replace(secrets, 'openai', id, value))).toBe('key_already_saved');
    // A key may be saved again in its own place, and after it was removed.
    await labeledKeys.replace(secrets, 'openai', id, canaryKey());
    const work = secrets.slots.of('openai').slots.find(({ label }) => label === 'Work')!;
    await labeledKeys.remove(secrets, 'openai', work.id);
    await labeledKeys.add(secrets, 'openai', 'Work', value);
  });

  test('the first key counts as well, and so does one in a key file', async () => {
    const secrets = new SecretStore(temporary.home, memoryKeychain());
    await secrets.useFile();
    const value = canaryKey();
    await secrets.set('openai', value);
    expect(await code(labeledKeys.add(secrets, 'openai', 'Again', value))).toBe('key_already_saved');
    expect(await labels(secrets)).toEqual(['']);
  });

  test('after a restart it is known again without a window, and a key that can’t be compared never stops a new one', async () => {
    const kept = memoryKeychain();
    const value = canaryKey();
    await labeledKeys.add(new SecretStore(temporary.home, kept), 'openai', 'Work', value);
    let locked = false;
    const windows: boolean[] = [];
    let mayShow = true;
    const mac: MacKeychain = { identity: 'a'.repeat(64), windows: (on) => { mayShow = on; return true; }, locked: () => locked, unlock: async () => { locked = false; return true; } };
    const watched: Keychain = { ...kept, get: async (query) => { windows.push(mayShow); return kept.get(query); } };
    const restarted = () => new SecretStore(temporary.home, new QuietKeychain(watched, mac));
    expect(await code(labeledKeys.add(restarted(), 'openai', 'Again', value))).toBe('key_already_saved');
    expect(windows).toEqual([false]);
    // Without a way to look quietly, nothing is read and nothing is lost.
    const plain = new SecretStore(temporary.home, { ...kept, get: async () => { throw new Error('This would ask the person'); } });
    await labeledKeys.add(plain, 'openai', 'Again', value);
    expect(await labels(plain)).toEqual(['', 'Work', 'Again']);
  });
});
