// Each key a data folder keeps in the keychain is stored under its own generation:
// `<folder id>:<key name>:<generation>`. A removal names the generation it removes,
// and the generation ends when the removal begins, so no key saved later, by this
// folder or by another one at the same path, is ever deleted by that removal.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { cpSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LumenError } from '../src/errors';
import { homeId, type Keychain, SECRETS, SecretStore } from '../src/secrets/store';
import { canaryKey, temporaryHome } from './helpers';

let temporary: ReturnType<typeof temporaryHome>;
let data: string;
beforeEach(() => {
  temporary = temporaryHome();
  data = join(temporary.home, 'data');
  mkdirSync(data, { mode: 0o700 });
});
afterEach(() => temporary.cleanup());

/** A keychain shared by every folder, as the system's is; its deletes can be made to fail. */
function sharedKeychain() {
  const entries = new Map<string, string>();
  const calls: string[] = [];
  // A write that fails may have stored the value anyway ('stored-then-fail').
  const mode = { delete: 'ok' as 'ok' | 'fail', set: 'ok' as 'ok' | 'fail' | 'stored-then-fail' };
  const keychain: Keychain = {
    get: async ({ name }) => {
      calls.push(`get ${name}`);
      return entries.get(name) ?? null;
    },
    set: async ({ name, value }) => {
      calls.push(`set ${name}`);
      if (mode.set === 'fail') throw new Error('keychain refused');
      entries.set(name, value);
      if (mode.set === 'stored-then-fail') throw new Error('keychain refused');
    },
    delete: async ({ name }) => {
      calls.push(`delete ${name}`);
      if (mode.delete === 'fail') throw new Error('keychain refused');
      return entries.delete(name);
    },
  };
  return { keychain, entries, calls, mode };
}

let box: ReturnType<typeof sharedKeychain>;
beforeEach(() => {
  box = sharedKeychain();
});
const open = (dir = data) => new SecretStore(dir, box.keychain, SECRETS, { waitMs: 200 });
const codeOf = (work: Promise<unknown>) =>
  work.then(
    () => 'resolved',
    (error) => (error instanceof LumenError ? error.code : String(error))
  );
const accountsOf = (value: string) => [...box.entries].filter(([, held]) => held === value).map(([account]) => account);
type Removal = { name: string; id: string; account: string };
const removals = (dir = data) =>
  (JSON.parse(readFileSync(join(dir, 'key-removals.json'), 'utf8')) as { removals: Removal[] }).removals;

/** Starts a removal of `openai` whose keychain delete fails, so it stays waiting. */
async function waitingRemoval(dir = data) {
  box.mode.delete = 'fail';
  expect(await codeOf(open(dir).delete('openai'))).toBe('keychain_unavailable');
  box.mode.delete = 'ok';
  const [removal] = removals(dir);
  return removal as Removal;
}

describe('keychain generations', () => {
  test('a key is stored under its generation; each save gets a new one and removes the one it replaces', async () => {
    const first = canaryKey();
    await open().set('openai', first);
    const account = accountsOf(first)[0] as string;
    expect(account).toMatch(new RegExp(`^${homeId(data)}:openai:[0-9a-f]{16}$`));

    const again = canaryKey();
    await open().set('openai', again);
    expect(accountsOf(again)).toHaveLength(1);
    expect(accountsOf(again)[0]).not.toBe(account);
    expect(accountsOf(first)).toEqual([]);
    expect(box.entries.size).toBe(1);

    await open().delete('openai');
    expect(box.entries.size).toBe(0);
    const later = canaryKey();
    await open().set('openai', later);
    expect(accountsOf(later)).toHaveLength(1);
    expect(accountsOf(later)[0]).not.toBe(account);
    expect(await open().get('openai')).toBe(later);
  });

  test('a removal ends its generation in the record as it begins, so no deleted account stays named', async () => {
    const generations = () =>
      (JSON.parse(readFileSync(join(data, 'key-generations.json'), 'utf8')) as { generations: Record<string, string> })
        .generations;
    await open().set('openai', canaryKey());
    expect(generations().openai).toBeDefined();
    await open().delete('openai');
    expect(generations().openai).toBeUndefined();

    // Also while the removal still waits for the keychain.
    await open().set('openai', canaryKey());
    await waitingRemoval();
    expect(generations().openai).toBeUndefined();
  });

  test('a removal names the generation it removes', async () => {
    const key = canaryKey();
    await open().set('openai', key);
    const account = accountsOf(key)[0] as string;
    expect((await waitingRemoval()).account).toBe(account);
  });

  test('a removal left waiting in a folder set aside never deletes a key saved later at the same path', async () => {
    const first = canaryKey();
    await open().set('openai', first);
    await waitingRemoval();
    const aside = join(temporary.home, 'aside');
    renameSync(data, aside);

    mkdirSync(data, { mode: 0o700 });
    const second = canaryKey();
    await open().set('openai', second);

    // The old folder comes back to the path, and finishes its removal there.
    renameSync(data, join(temporary.home, 'second-aside'));
    renameSync(aside, data);
    expect(await open().get('openai')).toBeNull();
    expect(accountsOf(first)).toEqual([]);
    expect(accountsOf(second)).toHaveLength(1);
  });

  test('an older copy of the folder brought back never deletes a key saved after its removal was ended', async () => {
    const first = canaryKey();
    await open().set('openai', first);
    const { id } = await waitingRemoval();
    const copy = join(temporary.home, 'copy');
    cpSync(data, copy, { recursive: true });

    await open().clearPendingRemoval('openai', id);
    const second = canaryKey();
    await open().set('openai', second);

    rmSync(data, { recursive: true, force: true });
    cpSync(copy, data, { recursive: true });
    expect(await open().get('openai')).toBeNull();
    expect(accountsOf(first)).toEqual([]);
    expect(accountsOf(second)).toHaveLength(1);
  });

  test('a backup taken before a removal, restored and saved to, never has its new key deleted by that removal', async () => {
    const first = canaryKey();
    await open().set('openai', first);
    const backup = join(temporary.home, 'backup');
    cpSync(data, backup, { recursive: true });
    await waitingRemoval();
    const aside = join(temporary.home, 'aside');
    renameSync(data, aside);

    // The backup is restored at the path and the key is saved again there.
    cpSync(backup, data, { recursive: true });
    const second = canaryKey();
    await open().set('openai', second);
    expect(await open().get('openai')).toBe(second);

    // The folder with the waiting removal comes back and finishes it.
    renameSync(data, join(temporary.home, 'restored-aside'));
    renameSync(aside, data);
    expect(await open().get('openai')).toBeNull();
    expect(accountsOf(first)).toEqual([]);
    expect(accountsOf(second)).toHaveLength(1);
  });

  test('a save that cannot remove the generation it replaces keeps the new key, and that removal waits', async () => {
    const first = canaryKey();
    await open().set('openai', first);
    const account = accountsOf(first)[0] as string;
    box.mode.delete = 'fail';
    const second = canaryKey();
    expect(await codeOf(open().set('openai', second))).toBe('key_removal_pending');
    expect(removals().map((removal) => removal.account)).toEqual([account]);
    expect(accountsOf(second)).toHaveLength(1);
    expect(await codeOf(open().get('openai'))).toBe('key_removal_pending');
    box.mode.delete = 'ok';
    expect(await open().get('openai')).toBe(second);
    expect(accountsOf(first)).toEqual([]);
  });

  test('a save whose keychain write fails keeps the key saved before, and says the new one was not saved', async () => {
    const first = canaryKey();
    await open().set('openai', first);
    const account = accountsOf(first)[0] as string;
    box.mode.set = 'fail';
    let error: LumenError | null = null;
    try {
      await open().set('openai', canaryKey());
    } catch (caught) {
      error = caught as LumenError;
    }
    expect(error?.code).toBe('key_not_saved');
    expect(error?.message).toMatch(/was NOT saved/);
    expect(error?.message).toMatch(/kept and is still the one used/);
    expect(error?.message).toMatch(/try again/i);
    expect(accountsOf(first)).toEqual([account]);
    expect(box.entries.size).toBe(1);
    expect(removals()).toEqual([]);
    box.mode.set = 'ok';
    expect(await open().get('openai')).toBe(first);
  });

  test('a write that fails after storing the value leaves no entry behind, and keeps the key saved before', async () => {
    const first = canaryKey();
    await open().set('openai', first);
    box.mode.set = 'stored-then-fail';
    const second = canaryKey();
    expect(await codeOf(open().set('openai', second))).toBe('key_not_saved');
    expect(accountsOf(second)).toEqual([]);
    expect(removals()).toEqual([]);
    box.mode.set = 'ok';
    expect(await open().get('openai')).toBe(first);
  });

  test('a failed save whose new entry the keychain does not let go says no key is used until it does', async () => {
    const first = canaryKey();
    await open().set('openai', first);
    box.mode.set = 'stored-then-fail';
    box.mode.delete = 'fail';
    const second = canaryKey();
    let error: LumenError | null = null;
    try {
      await open().set('openai', second);
    } catch (caught) {
      error = caught as LumenError;
    }
    expect(error?.code).toBe('key_not_saved');
    expect(error?.message).toMatch(/was NOT saved/);
    expect(error?.message).not.toMatch(/still the one used/);
    expect(error?.message).toMatch(/no key is used until/);
    expect(await codeOf(open().get('openai'))).toBe('key_removal_pending');
    box.mode.delete = 'ok';
    expect(await open().get('openai')).toBe(first);
    expect(accountsOf(second)).toEqual([]);
  });

  test('removing a key after a failed save whose new entry was not let go removes the key saved before', async () => {
    const first = canaryKey();
    await open().set('openai', first);
    box.mode.set = 'stored-then-fail';
    box.mode.delete = 'fail';
    const second = canaryKey();
    expect(await codeOf(open().set('openai', second))).toBe('key_not_saved');
    box.mode.set = 'ok';
    box.mode.delete = 'ok';
    expect(await open().delete('openai')).toEqual({ keychainChecked: true });
    expect(await open().get('openai')).toBeNull();
    expect(box.entries.size).toBe(0);
    expect(removals()).toEqual([]);
  });

  test('removing a key after such a failed save while the keychain still refuses is not reported done', async () => {
    const first = canaryKey();
    await open().set('openai', first);
    box.mode.set = 'stored-then-fail';
    box.mode.delete = 'fail';
    expect(await codeOf(open().set('openai', canaryKey()))).toBe('key_not_saved');
    expect(await codeOf(open().delete('openai'))).not.toBe('resolved');
    expect(accountsOf(first)).toHaveLength(1);
    box.mode.delete = 'ok';
    expect(await open().delete('openai')).toEqual({ keychainChecked: true });
    expect(await open().get('openai')).toBeNull();
    expect(box.entries.size).toBe(0);
  });

  test('removing a key that was never in the keychain makes no keychain call', async () => {
    await open().useFile();
    await open().set('openai', canaryKey());
    expect(await open().delete('openai')).toEqual({ keychainChecked: true });
    expect(box.calls).toEqual([]);
    expect(JSON.parse(readFileSync(join(data, 'secrets.json'), 'utf8'))).toEqual({});
  });

  test('a key is read only under its recorded generation, never under an account without one', async () => {
    // Entries a candidate (`openai`) or an unreleased build (`<id>:openai`) left behind.
    box.entries.set('openai', canaryKey());
    box.entries.set(`${homeId(data)}:openai`, canaryKey());
    expect(await open().get('openai')).toBeNull();

    const key = canaryKey();
    await open().set('openai', key);
    // The generation's entry is deleted by hand: nothing else is read in its place.
    box.entries.delete(accountsOf(key)[0] as string);
    expect(await open().get('openai')).toBeNull();
  });

  test('removing a key again finishes its waiting removal by deleting the entry that removal recorded', async () => {
    const key = canaryKey();
    await open().set('openai', key);
    await waitingRemoval();
    expect(accountsOf(key)).toHaveLength(1);
    expect(await open().delete('openai')).toEqual({ keychainChecked: true });
    expect(accountsOf(key)).toEqual([]);
    expect(removals()).toEqual([]);
  });

  test('a damaged record of generations uses no keychain key and changes none', async () => {
    await open().set('openai', canaryKey());
    const entries = new Map(box.entries);
    box.calls.length = 0;
    writeFileSync(join(data, 'key-generations.json'), '{"generations":{"openai":"not-a-generation"}}\n', {
      mode: 0o600,
    });
    expect(await codeOf(open().get('openai'))).toBe('key_generations_damaged');
    expect(await codeOf(open().set('openai', canaryKey()))).toBe('key_generations_damaged');
    expect(await codeOf(open().delete('openai'))).toBe('key_generations_damaged');
    expect(box.calls).toEqual([]);
    expect(box.entries).toEqual(entries);
  });
});
