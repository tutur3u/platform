// A data folder is resolved to its real path once, when the store opens. The
// keychain id, the key file, its lock and the record of removals all come from that
// one path, so a link to the folder that is pointed elsewhere while Lumen runs moves
// none of them, and two stores of one process opened through different spellings of
// one folder agree on everything, including which key change is running.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LumenError } from '../src/errors';
import { homeId, type Keychain, SECRETS, SecretStore } from '../src/secrets/store';
import { canaryKey, keychainAccount, temporaryHome } from './helpers';

let temporary: ReturnType<typeof temporaryHome>;
let folderA: string;
let folderB: string;
let link: string;
beforeEach(() => {
  temporary = temporaryHome();
  folderA = join(temporary.home, 'a');
  folderB = join(temporary.home, 'b');
  link = join(temporary.home, 'data');
  mkdirSync(folderA, { mode: 0o700 });
  mkdirSync(folderB, { mode: 0o700 });
  symlinkSync(folderA, link);
});
afterEach(() => temporary.cleanup());

/** A keychain shared by every folder, as the system's is; deletes are noted, and calls can fail or hang. */
function sharedKeychain() {
  const entries = new Map<string, string>();
  const deletes: string[] = [];
  const mode = { set: 'ok' as 'ok' | 'hang', delete: 'ok' as 'ok' | 'fail' };
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const keychain: Keychain = {
    get: async ({ name }) => entries.get(name) ?? null,
    set: async ({ name, value }) => {
      if (mode.set === 'hang') await held;
      entries.set(name, value);
    },
    delete: async ({ name }) => {
      deletes.push(name);
      if (mode.delete === 'fail') throw new Error('keychain refused');
      return entries.delete(name);
    },
  };
  return { keychain, entries, deletes, mode, release: () => release() };
}

const open = (home: string, keychain: Keychain, waitMs = 200) => new SecretStore(home, keychain, SECRETS, { waitMs });

async function rejection(work: Promise<unknown>) {
  try {
    await work;
  } catch (error) {
    return error as LumenError;
  }
  throw new Error('expected a rejection');
}

/** Every file in `folder` with its contents. */
const snapshot = (folder: string) =>
  Object.fromEntries(readdirSync(folder).map((name) => [name, readFileSync(join(folder, name), 'utf8')]));

/** Points the link, which the store was opened through, at folder B instead. */
function retarget() {
  rmSync(link);
  symlinkSync(folderB, link);
}

describe('a link to the data folder pointed elsewhere while Lumen runs', () => {
  test('a removal works only on the folder the store opened: its keychain entry, record and key file lock', async () => {
    const shared = sharedKeychain();
    const keyB = canaryKey();
    await open(folderB, shared.keychain).set('openai', keyB);
    const store = open(link, shared.keychain);
    await store.set('openai', canaryKey());
    const accountA = keychainAccount(folderA, 'openai');
    retarget();
    const before = snapshot(folderB);

    expect(await store.delete('openai')).toEqual({ keychainChecked: true });
    expect(shared.deletes).toEqual([accountA]);
    expect(accountA.startsWith(`${homeId(folderA)}:openai:`)).toBe(true);
    expect(shared.entries.get(keychainAccount(folderB, 'openai'))).toBe(keyB);
    // Nothing of B was read as the store's own or changed: no record, no lock.
    expect(snapshot(folderB)).toEqual(before);
    expect(existsSync(join(folderB, 'key-removals.json'))).toBe(false);
    expect(JSON.parse(readFileSync(join(folderA, 'key-removals.json'), 'utf8'))).toEqual({ removals: [] });
  });

  test("a removal never waits for, or works under, the other folder's lock", async () => {
    const shared = sharedKeychain();
    const store = open(link, shared.keychain);
    await store.set('openai', canaryKey());
    const accountA = keychainAccount(folderA, 'openai');
    retarget();
    const lockB = join(folderB, 'secrets.json.lock');
    writeFileSync(lockB, JSON.stringify({ pid: process.pid, at: Date.now(), nonce: 'held-by-b' }), { mode: 0o600 });

    expect(await store.delete('openai')).toEqual({ keychainChecked: true });
    expect(shared.deletes).toEqual([accountA]);
    expect(readFileSync(lockB, 'utf8')).toContain('held-by-b');
    expect(existsSync(join(folderA, 'secrets.json.lock'))).toBe(false);
  });

  test('a saved key is kept with the folder the store opened, under its keychain id', async () => {
    const shared = sharedKeychain();
    const store = open(link, shared.keychain);
    await store.useFile();
    retarget();
    const key = canaryKey();
    await store.set('openai', key);
    expect(JSON.parse(readFileSync(join(folderA, 'secrets.json'), 'utf8'))).toEqual({ openai: key });
    expect(existsSync(join(folderB, 'secrets.json'))).toBe(false);
    expect(await store.get('openai')).toBe(key);
  });
});

test('two stores of one process opened through different spellings of a folder agree a key change is running', async () => {
  const shared = sharedKeychain();
  shared.mode.set = 'hang';
  const key = canaryKey();
  const saving = open(folderA, shared.keychain).set('openai', key);
  await Bun.sleep(30);
  const error = await rejection(open(link, shared.keychain).set('google', canaryKey()));
  expect(error.code).toBe('key_change_running');
  expect(error.message).not.toContain('/');
  shared.release();
  await saving;
});

test('removing a key again in a copied folder is refused before the record or the key file is written', async () => {
  const shared = sharedKeychain();
  await open(folderA, shared.keychain).set('openai', canaryKey());
  shared.mode.delete = 'fail';
  expect((await rejection(open(folderA, shared.keychain).delete('openai'))).code).toBe('keychain_unavailable');
  shared.mode.delete = 'ok';
  shared.deletes.length = 0;
  const copy = join(temporary.home, 'copy');
  cpSync(folderA, copy, { recursive: true });
  const before = snapshot(copy);

  expect((await rejection(open(copy, shared.keychain).delete('openai'))).code).toBe('removal_in_other_folder');
  expect(snapshot(copy)).toEqual(before);
  expect(shared.deletes).toEqual([]);
});
