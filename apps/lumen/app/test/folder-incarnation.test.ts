// A store works only on the data folder it opened. A folder put in its place at the
// same path (a new folder, a link to another folder) while the store is open is
// never read or changed through it: every key read and every key change first
// checks that the folder at the path is still the one opened, and stops otherwise.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, readdirSync, renameSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { LumenError } from '../src/errors';
import { type Keychain, SECRETS, SecretStore } from '../src/secrets/store';
import { canaryKey, temporaryHome } from './helpers';

let temporary: ReturnType<typeof temporaryHome>;
let data: string;
let elsewhere: string;
beforeEach(() => {
  temporary = temporaryHome();
  data = join(temporary.home, 'data');
  elsewhere = join(temporary.home, 'elsewhere');
  mkdirSync(data, { mode: 0o700 });
  mkdirSync(elsewhere, { mode: 0o700 });
});
afterEach(() => temporary.cleanup());

/** A keychain that counts every call. */
function countingKeychain() {
  const entries = new Map<string, string>();
  const calls = { get: 0, set: 0, delete: 0 };
  const keychain: Keychain = {
    get: async ({ name }) => {
      calls.get += 1;
      return entries.get(name) ?? null;
    },
    set: async ({ name, value }) => {
      calls.set += 1;
      entries.set(name, value);
    },
    delete: async ({ name }) => {
      calls.delete += 1;
      return entries.delete(name);
    },
  };
  return { keychain, entries, calls };
}

const codeOf = (work: Promise<unknown>) =>
  work.then(
    () => 'resolved',
    (error) => (error instanceof LumenError ? error.code : String(error))
  );

/** Puts a different folder at the data folder's path, as a new folder or as a link. */
const replacements = {
  'a new folder': () => {
    renameSync(data, join(temporary.home, 'set-aside'));
    mkdirSync(data, { mode: 0o700 });
    return data;
  },
  'a link to another folder': () => {
    renameSync(data, join(temporary.home, 'set-aside'));
    symlinkSync(elsewhere, data);
    return elsewhere;
  },
};

describe('a data folder replaced at its path while the store is open', () => {
  for (const [kind, replace] of Object.entries(replacements)) {
    test(`with ${kind}, saving, removing and reading a key stop and touch neither folder nor the keychain`, async () => {
      const { keychain, calls } = countingKeychain();
      const store = new SecretStore(data, keychain, SECRETS, { waitMs: 200 });
      await store.set('openai', canaryKey());
      const before = { ...calls };
      const other = replace();

      expect(await codeOf(store.set('openai', canaryKey()))).toBe('data_folder_changed');
      expect(await codeOf(store.delete('openai'))).toBe('data_folder_changed');
      expect(await codeOf(store.get('openai'))).toBe('data_folder_changed');
      expect(await codeOf(store.useFile())).toBe('data_folder_changed');

      expect(calls).toEqual(before);
      expect(readdirSync(other)).toEqual([]);
    });
  }

  test('with the folder removed, a key change stops instead of creating files at the path', async () => {
    const { keychain } = countingKeychain();
    const store = new SecretStore(data, keychain, SECRETS, { waitMs: 200 });
    await store.useFile();
    rmSync(data, { recursive: true, force: true });

    expect(await codeOf(store.set('openai', canaryKey()))).toBe('data_folder_changed');
    expect(() => readdirSync(data)).toThrow();
  });

  test('the folder it opened goes on working as before', async () => {
    const { keychain } = countingKeychain();
    const store = new SecretStore(data, keychain, SECRETS, { waitMs: 200 });
    const key = canaryKey();
    await store.set('openai', key);
    expect(await store.get('openai')).toBe(key);
    expect(await store.delete('openai')).toEqual({ keychainChecked: true });
    expect(await store.get('openai')).toBeNull();
  });
});
