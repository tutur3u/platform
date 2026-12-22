import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  chmodSync,
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import { redact, registerSecret } from '../src/secrets/redact';
import { type Keychain, SecretStore } from '../src/secrets/store';
import { canaryKey, keychainAccount, memoryKeychain, temporaryHome } from './helpers';

let temporary: ReturnType<typeof temporaryHome>;
let keychain: ReturnType<typeof memoryKeychain>;
let secrets: SecretStore;
let file = '';

beforeEach(() => {
  temporary = temporaryHome();
  keychain = memoryKeychain();
  secrets = new SecretStore(temporary.home, keychain);
  file = join(temporary.home, 'secrets.json');
});
afterEach(() => temporary.cleanup());

const failing = (value: string): Keychain => {
  const fail = async (): Promise<never> => {
    throw new Error(`locked, while handling ${value}`);
  };
  return { get: fail, set: fail, delete: fail };
};

async function rejection(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return error as { code?: string; detail?: string; message: string };
  }
  throw new Error('expected a rejection');
}

describe('key storage', () => {
  test('uses the keychain and writes no file', async () => {
    const key = canaryKey();
    await secrets.set('openai', `  ${key}\n`);
    expect(await secrets.get('openai')).toBe(key);
    expect(keychain.entries.get(keychainAccount(temporary.home, 'openai'))).toBe(key);
    expect(existsSync(file)).toBe(false);
  });

  test('a failing keychain stops the save, with no file fallback', async () => {
    const key = canaryKey();
    const broken = new SecretStore(temporary.home, failing(key));
    const error = await rejection(broken.set('openai', key));
    expect(error.code).toBe('key_not_saved');
    expect(`${error.message} ${error.detail}`).not.toContain(key);
    expect((await rejection(broken.get('openai'))).code).toBe('keychain_unavailable');
    expect((await rejection(broken.delete('openai'))).code).toBe('keychain_unavailable');
    expect(existsSync(file)).toBe(false);
    expect((await broken.status()).keys.find((item) => item.name === 'openai')).toMatchObject({ set: false, pending: true });
  });

  test('the file is used only after it is chosen, and only the owner can read it', async () => {
    await secrets.useFile();
    expect(secrets.backend).toBe('file');
    const key = canaryKey();
    await secrets.set('anthropic', key);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(statSync(temporary.home).mode & 0o777).toBe(0o700);
    expect(await secrets.get('anthropic')).toBe(key);
    expect(keychain.entries.size).toBe(0);
  });

  test('refuses a key file or directory that others can read', async () => {
    await secrets.useFile();
    await secrets.set('openai', canaryKey());
    for (const [path, loose, tight] of [
      [file, 0o640, 0o600],
      [file, 0o604, 0o600],
      [temporary.home, 0o750, 0o700],
    ] as const) {
      chmodSync(path, loose);
      expect((await rejection(secrets.get('openai'))).code).toBe('insecure_key_file');
      expect((await rejection(secrets.set('openai', canaryKey()))).code).toBe('insecure_key_file');
      chmodSync(path, tight);
    }
    expect(await secrets.get('openai')).not.toBeNull();
  });

  test('refuses a link and leaves its target alone', async () => {
    const target = join(temporary.home, 'elsewhere.json');
    writeFileSync(target, '{}', { mode: 0o600 });
    symlinkSync(target, file);
    expect((await rejection(secrets.get('openai'))).code).toBe('insecure_key_file');
    expect((await rejection(secrets.set('openai', canaryKey()))).code).toBe('insecure_key_file');
    expect(readFileSync(target, 'utf8')).toBe('{}');
  });

  test('a damaged file is reported without quoting it', async () => {
    const key = canaryKey();
    writeFileSync(file, `{"openai": ${key}`, { mode: 0o600 });
    const error = await rejection(secrets.get('openai'));
    expect(error.code).toBe('insecure_key_file');
    expect(`${error.message} ${error.detail}`).not.toContain(key);
  });

  test('delete removes the key from both places', async () => {
    await secrets.set('openai', canaryKey());
    await secrets.useFile();
    await secrets.set('openai', canaryKey());
    expect(keychain.entries.size).toBe(1);
    await secrets.delete('openai');
    expect(keychain.entries.size).toBe(0);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({});
  });

  test('going back to the keychain deletes the file', async () => {
    await secrets.useFile();
    await secrets.set('openai', canaryKey());
    await secrets.useKeychain();
    expect(existsSync(file)).toBe(false);
    expect(await secrets.get('openai')).toBeNull();
  });

  test('rejects things that are not keys, and unknown names', async () => {
    for (const value of ['', 'short', 'has spaces in it', `line\nbreak-123456`, 'x'.repeat(513), 12345678]) {
      expect((await rejection(secrets.set('openai', value))).code).toBe('invalid_key');
    }
    expect((await rejection(secrets.set('__proto__', canaryKey()))).code).toBe('unknown_key');
  });

  test('asking which keys are set does not read a saved key again', async () => {
    await secrets.set('openai', canaryKey());
    const reads: string[] = [];
    const counted = new SecretStore(temporary.home, {
      ...keychain,
      get: async (query) => {
        reads.push(query.name);
        return keychain.get(query);
      },
    });
    const isSet = async () => (await counted.status()).keys.find((item) => item.name === 'openai')?.set;
    expect(await isSet()).toBe(true);
    expect(await isSet()).toBe(true);
    expect(reads.filter((name) => name === keychainAccount(temporary.home, 'openai'))).toHaveLength(1);
    await counted.delete('openai');
    expect(await isSet()).toBe(false);
  });

  test('status says set or not set, never the value', async () => {
    const key = canaryKey();
    await secrets.set('google', key);
    const status = await secrets.status();
    expect(status.keys.find((item) => item.name === 'google')?.set).toBe(true);
    expect(status.keys.find((item) => item.name === 'openai')?.set).toBe(false);
    expect(JSON.stringify(status)).not.toContain(key);
  });
});

describe('a removal the keychain could not finish', () => {
  /** A keychain that can be locked, like one in a session that is not logged in. */
  function lockable() {
    const inner = memoryKeychain();
    const state = { locked: false };
    const guard =
      <T, A>(run: (query: A) => Promise<T>) =>
      async (query: A) => {
        if (state.locked) throw new Error('locked');
        return run(query);
      };
    return {
      state,
      entries: inner.entries,
      keychain: { get: guard(inner.get), set: guard(inner.set), delete: guard(inner.delete) } as Keychain,
    };
  }

  test('blocks the old key across a restart and a change of store, until the keychain removes it', async () => {
    const box = lockable();
    let store = new SecretStore(temporary.home, box.keychain);
    const old = canaryKey();
    await store.set('openai', old);
    const account = keychainAccount(temporary.home, 'openai');
    await store.useFile();
    await store.set('openai', canaryKey());

    box.state.locked = true;
    expect(await store.delete('openai')).toMatchObject({ keychainChecked: false });
    expect(box.entries.get(account)).toBe(old);

    store = new SecretStore(temporary.home, box.keychain);
    expect((await store.status()).keys.find((item) => item.name === 'openai')).toMatchObject({
      set: false,
      pending: true,
    });
    // No key is saved while the old one may still be in the keychain.
    expect((await rejection(store.set('openai', canaryKey()))).code).toBe('key_removal_pending');
    expect((await rejection(store.get('openai'))).code).toBe('key_removal_pending');
    await store.useKeychain();
    expect((await rejection(store.get('openai'))).code).toBe('key_removal_pending');
    const files = readdirSync(temporary.home).map((name) => readFileSync(join(temporary.home, name), 'latin1'));
    expect(files.join('')).not.toContain(old);

    box.state.locked = false;
    expect(await store.get('openai')).toBeNull();
    expect(box.entries.has(account)).toBe(false);
    expect((await store.status()).keys.find((item) => item.name === 'openai')).toMatchObject({
      set: false,
      pending: false,
    });
  });

  test('with the keychain store, a removal it refused is finished before the key is used or replaced', async () => {
    const box = lockable();
    const store = new SecretStore(temporary.home, box.keychain);
    await store.set('openai', canaryKey());
    const account = keychainAccount(temporary.home, 'openai');
    box.state.locked = true;
    expect((await rejection(store.delete('openai'))).code).toBe('keychain_unavailable');
    box.state.locked = false;
    expect(await store.get('openai')).toBeNull();
    expect(box.entries.has(account)).toBe(false);

    await store.set('anthropic', canaryKey());
    box.state.locked = true;
    await rejection(store.delete('anthropic'));
    box.state.locked = false;
    const replacement = canaryKey();
    await store.set('anthropic', replacement);
    expect(await store.get('anthropic')).toBe(replacement);
  });

  test('a generation with that provider is refused and nothing is sent', async () => {
    const box = lockable();
    const calls: string[] = [];
    const app = openApp(temporary.home, {
      keychain: box.keychain,
      fetch: async (input) => {
        calls.push(String(input));
        return new Response(null, { status: 500 });
      },
    });
    try {
      await app.secrets.set('openai', canaryKey());
      await app.secrets.useFile();
      box.state.locked = true;
      const remove = app.routes.find((route) => route.path === '/api/keys/:name' && route.method === 'DELETE')!;
      const removed = await remove.handle({ params: { name: 'openai' }, query: new URLSearchParams(), body: {} });
      expect(removed).toMatchObject({ keychainChecked: false });
      expect((await rejection(app.secrets.set('openai', canaryKey()))).code).toBe('key_removal_pending');
      const run = app.generation.run({ collectionId: 'default-notes', provider: 'openai', instruction: 'x', count: 1 });
      expect((await rejection(run)).code).toBe('key_removal_pending');
      expect(calls).toEqual([]);
      const status = await app.routes.find((route) => route.path === '/api/keys' && route.method === 'GET')!.handle({
        params: {},
        query: new URLSearchParams(),
        body: {},
      });
      expect(JSON.stringify(status)).toContain('"name":"openai","label":"OpenAI","set":false,"pending":true');
    } finally {
      app.db.close();
    }
  });

  test('a damaged record of removals blocks every key and deletes none', async () => {
    const key = canaryKey();
    await secrets.set('openai', key);
    writeFileSync(join(temporary.home, 'key-removals.json'), 'not json', { mode: 0o600 });
    expect((await rejection(secrets.get('openai'))).code).toBe('key_removal_pending');
    expect(keychain.entries.get(keychainAccount(temporary.home, 'openai'))).toBe(key);
  });
});

describe('redaction', () => {
  test('removes a known key in full, shortened and URL-encoded', () => {
    // No known prefix, so only knowing the value can catch the shortened forms.
    const key = `${canaryKey(['q', 'z-'])}+/=end9`;
    registerSecret(key);
    const forms = [
      key,
      encodeURIComponent(key),
      `${key.slice(0, 6)}...${key.slice(-4)}`,
      `${key.slice(0, 3)}${'*'.repeat(20)}${key.slice(-4)}`,
    ];
    for (const form of forms) {
      const output = redact(`Incorrect API key provided: ${form}. Check it.`);
      expect(output).not.toContain(form);
      expect(output).not.toContain(key.slice(-4));
      expect(output).toContain('Check it.');
    }
  });

  test('removes headers and query keys it has never seen', () => {
    const unseen = ['zz', 'unseen', 'value', '123456'].join('');
    for (const text of [
      `Authorization: Bearer ${unseen}`,
      `{"x-api-key":"${unseen}"}`,
      `x-goog-api-key=${unseen}`,
      `GET https://example.test/v1?alt=json&key=${unseen}&n=1`,
    ]) {
      expect(redact(text)).not.toContain(unseen);
    }
  });
});
