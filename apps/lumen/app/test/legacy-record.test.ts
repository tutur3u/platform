// A record of removals in the legacy format of development builds, exactly
// {"names": [...]}, does not say which keychain entry each removal deletes. It is
// never filled in with this folder's entries: it is left as written, and while it
// names any key no key is used. Any other shape stays refused.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Keychain, SECRETS, SecretStore } from '../src/secrets/store';
import { canaryKey, keychainAccount, memoryKeychain, temporaryHome } from './helpers';

let temporary: ReturnType<typeof temporaryHome>;
beforeEach(() => {
  temporary = temporaryHome();
});
afterEach(() => temporary.cleanup());

const recordFile = () => join(temporary.home, 'key-removals.json');
const keyFile = () => join(temporary.home, 'secrets.json');
const writeRecord = (text: string) => writeFileSync(recordFile(), text, { mode: 0o600 });
const record = () =>
  JSON.parse(readFileSync(recordFile(), 'utf8')) as {
    removals: { name: string; id: string; fileDone: boolean; account: string }[];
  };

async function rejection(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return error as { code?: string; message?: string };
  }
  throw new Error('expected a rejection');
}

/** A keychain that notes every call and what the record held at each delete. */
function watchedKeychain() {
  const inner = memoryKeychain();
  const state = { failing: false, reads: [] as string[], deletes: [] as string[], recordAtDelete: [] as string[] };
  const keychain: Keychain = {
    get: async (query) => {
      state.reads.push(query.name);
      return inner.get(query);
    },
    set: inner.set,
    delete: async (query) => {
      state.deletes.push(query.name);
      state.recordAtDelete.push(existsSync(recordFile()) ? readFileSync(recordFile(), 'utf8') : '');
      if (state.failing) throw new Error('keychain unavailable');
      return inner.delete(query);
    },
  };
  return { keychain, state, entries: inner.entries };
}

/** A file-store user whose old key is in both stores, and a legacy record that lists it. */
async function legacyUser(names: string[] = ['openai', 'google']) {
  const box = watchedKeychain();
  const open = (options = {}) => new SecretStore(temporary.home, box.keychain, SECRETS, { waitMs: 200, ...options });
  const old = canaryKey();
  await open().set('openai', old);
  await open().useFile();
  await open().set('openai', old);
  box.state.reads.length = 0;
  writeRecord(`${JSON.stringify({ names })}\n`);
  return { box, open, old };
}

describe('a legacy record that names keys', () => {
  test('is left as written: no key is used, nothing is filled in or removed, and every key shows as pending', async () => {
    const { box, open, old } = await legacyUser(['openai', 'google']);
    const before = readFileSync(recordFile(), 'utf8');
    const keys = readFileSync(keyFile(), 'utf8');
    const status = await open().status();
    expect(status.keys.every((key) => key.pending && !key.set && key.removal === null)).toBe(true);
    expect((await rejection(open().get('openai'))).code).toBe('key_removal_pending');
    expect((await rejection(open().set('openai', canaryKey()))).code).toBe('key_removal_pending');
    expect((await rejection(open().delete('openai'))).code).toBe('key_removal_pending');
    expect((await rejection(open().get('anthropic'))).code).toBe('key_removal_pending');
    expect(readFileSync(recordFile(), 'utf8')).toBe(before);
    expect(readFileSync(keyFile(), 'utf8')).toBe(keys);
    expect(keys).toContain(old);
    expect(box.entries.get(keychainAccount(temporary.home, 'openai'))).toBe(old);
    expect(box.state.deletes).toEqual([]);
    expect(box.state.reads).toEqual([]);
  });

  test('says it was written by a development build and is ended by hand', async () => {
    const { open } = await legacyUser(['openai']);
    const error = (await rejection(open().get('openai'))) as { code?: string; message?: string };
    expect(error.code).toBe('key_removal_pending');
    expect(error.message).toContain('development build');
    expect(error.message).toContain('README');
  });

  test('is never read as permission to touch a keychain entry without a data folder id', async () => {
    const { box, open } = await legacyUser(['openai']);
    const unscoped = canaryKey();
    box.entries.set('openai', unscoped);
    await open().status();
    expect((await rejection(open().get('openai'))).code).toBe('key_removal_pending');
    expect(box.entries.get('openai')).toBe(unscoped);
    expect([...box.state.reads, ...box.state.deletes]).toEqual([]);
  });

  test('a confirmation given against it is refused, and the record is left as written', async () => {
    const { box, open, old } = await legacyUser(['openai']);
    const before = readFileSync(recordFile());
    // Well formed, but no legacy entry has an id to match.
    const id = crypto.randomUUID().replaceAll('-', '').slice(0, 16);
    expect((await rejection(open().clearPendingRemoval('openai', id))).code).toBe('removal_changed');
    expect(readFileSync(recordFile()).equals(before)).toBe(true);
    expect(JSON.parse(readFileSync(keyFile(), 'utf8'))).toEqual({ openai: old });
    expect(box.state.deletes).toEqual([]);
  });
});

describe('a legacy record that names no key', () => {
  test('holds no removal, and is left as written', async () => {
    const { box, open, old } = await legacyUser([]);
    const before = readFileSync(recordFile(), 'utf8');
    expect(await open().get('openai')).toBe(old);
    expect((await open().status()).keys.some((key) => key.pending)).toBe(false);
    expect(readFileSync(recordFile(), 'utf8')).toBe(before);
    expect(box.state.deletes).toEqual([]);
  });
});

describe('any other record shape', () => {
  for (const text of [
    // The unreleased 7ec7abd candidate's record: entries without a keychain account.
    '{"removals":[{"name":"openai","id":"0123456789abcdef","fileDone":true}]}',
    '{"names":["openai"],"extra":1}',
    '{"names":["openai"],"removals":[]}',
    // An empty legacy list beside anything else is not a record that names no key.
    '{"names":[],"extra":1}',
    '{"names":[],"extra":null}',
    '{"names":[],"removals":[]}',
    '{"names":[1]}',
    '{"names":"openai"}',
    '{"names":["openai","openai"]}',
    '["openai"]',
    '{}',
    'null',
  ]) {
    test(`is refused and left as it is: ${text}`, async () => {
      const { box, open, old } = await legacyUser(['openai']);
      writeRecord(text);
      const keys = readFileSync(keyFile(), 'utf8');
      const refusal = await rejection(open().get('openai'));
      expect(refusal.code).toBe('key_removal_pending');
      // Refused as a damaged record, not as a legacy one, whose advice differs.
      expect(refusal.message).toContain('is damaged');
      expect((await rejection(open().set('openai', canaryKey()))).code).toBe('key_removal_pending');
      expect((await rejection(open().delete('openai'))).code).toBe('key_removal_pending');
      expect((await open().status()).keys.every((key) => key.pending && !key.set)).toBe(true);
      expect(readFileSync(recordFile(), 'utf8')).toBe(text);
      expect(readFileSync(keyFile(), 'utf8')).toBe(keys);
      expect(keys).toContain(old);
      expect(box.state.deletes).toEqual([]);
    });
  }
});
