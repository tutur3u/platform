// A waiting removal is one of three kinds: a failed save's leftover entry, the entry of a
// generation a later save replaced, or the removal of the key itself. Only the last ends a
// named key. Synthetic values and an in-memory keychain only; the system keychain is never touched.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { labeledKeys } from '../src/secrets/labeled-keys';
import { storageName } from '../src/secrets/key-slots';
import { type Keychain, SecretStore } from '../src/secrets/store';
import { canaryKey, keychainAccount, memoryKeychain, temporaryHome } from './helpers';

let temporary: ReturnType<typeof temporaryHome>;
beforeEach(() => {
  temporary = temporaryHome();
});
afterEach(() => temporary.cleanup());

async function rejection(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return error as { code?: string };
  }
  throw new Error('expected a rejection');
}

/** An in-memory keychain whose deletes fail while `locked` is set. */
function lockable() {
  const box = memoryKeychain();
  const state = { locked: false };
  const keychain: Keychain = { ...box, delete: async (query) => (state.locked ? Promise.reject(new Error('locked')) : box.delete(query)) };
  return { box, state, keychain };
}

const openai = async (store: SecretStore) => (await store.status()).providers.find((item) => item.name === 'openai')!;

/** A named key `Work` in use, replaced while the keychain refuses to delete its old entry. */
async function replacedWithCleanupWaiting() {
  const { box, state, keychain } = lockable();
  const store = new SecretStore(temporary.home, keychain);
  const first = canaryKey();
  const second = canaryKey();
  const { id } = await labeledKeys.add(store, 'openai', 'Work', first);
  const name = storageName('openai', id);
  const old = keychainAccount(temporary.home, name);
  state.locked = true;
  expect((await rejection(labeledKeys.replace(store, 'openai', id, second))).code).toBe('key_removal_pending');
  const current = keychainAccount(temporary.home, name);
  expect(current).not.toBe(old);
  expect(box.entries.get(current)).toBe(second);
  expect(box.entries.get(old)).toBe(first);
  return { box, state, keychain, store, id, name, old, current, second };
}

describe('a replaced generation whose cleanup is waiting', () => {
  test('clearing it keeps the named key, still in use, with the new value', async () => {
    const { store, id, name, old, second, box } = await replacedWithCleanupWaiting();
    const removal = store.removals()?.get(name);
    expect(removal?.account).toBe(old);
    const cleared = await store.clearPendingRemoval(name, removal!.id);
    expect(cleared.keptAccount).toBe(old);
    const listed = await openai(store);
    expect(listed.active).toBe(id);
    expect(listed.slots.some((slot) => slot.id === id)).toBe(true);
    expect(await store.get('openai')).toBe(second);
    // The kept entry is the replaced one, named back to the owner; the new one is untouched.
    expect(box.entries.get(old)).toBeDefined();
  });

  test('removing the key afterwards removes both generations and the key leaves the list', async () => {
    const { store, state, id, old, current, box } = await replacedWithCleanupWaiting();
    // While the keychain still refuses, removal reports it is waiting and drops nothing.
    await rejection(labeledKeys.remove(store, 'openai', id));
    expect((await openai(store)).slots.some((slot) => slot.id === id)).toBe(true);
    state.locked = false;
    expect(await labeledKeys.remove(store, 'openai', id)).toMatchObject({ keychainChecked: true });
    expect(box.entries.has(old)).toBe(false);
    expect(box.entries.has(current)).toBe(false);
    expect([...box.entries.keys()].some((account) => account.includes(`openai.${id}`))).toBe(false);
    expect((await openai(store)).slots.some((slot) => slot.id === id)).toBe(false);
    expect(store.removals()?.size).toBe(0);
  });

  test('a restart finishes the cleanup and the new value is used', async () => {
    const { keychain, state, id, old, second, box } = await replacedWithCleanupWaiting();
    state.locked = false;
    const restarted = new SecretStore(temporary.home, keychain);
    expect(await restarted.get('openai')).toBe(second);
    expect(box.entries.has(old)).toBe(false);
    const listed = await openai(restarted);
    expect(listed.active).toBe(id);
    expect(listed.slots.find((slot) => slot.id === id)).toMatchObject({ pending: false, set: true });
  });

  test('a later save finishes the cleanup and keeps the key listed and in use', async () => {
    const { store, state, id, old, box } = await replacedWithCleanupWaiting();
    state.locked = false;
    const third = canaryKey();
    await labeledKeys.replace(store, 'openai', id, third);
    expect(box.entries.has(old)).toBe(false);
    expect(await store.get('openai')).toBe(third);
    expect((await openai(store)).active).toBe(id);
  });
});

describe('a save queued behind the deletion of a named key', () => {
  async function deletionWaiting() {
    const { state, keychain, box } = lockable();
    const store = new SecretStore(temporary.home, keychain);
    const { id } = await labeledKeys.add(store, 'openai', 'Work', canaryKey());
    const name = storageName('openai', id);
    state.locked = true;
    await rejection(labeledKeys.remove(store, 'openai', id));
    expect(store.removals()?.has(name)).toBe(true);
    state.locked = false;
    return { store, id, name, box };
  }

  test('a save by its storage name is refused once the deletion completes', async () => {
    const { store, id, name, box } = await deletionWaiting();
    const value = canaryKey();
    expect((await rejection(store.set(name, value))).code).toBe('key_slot_changed');
    expect([...box.entries.values()]).not.toContain(value);
    expect((await openai(store)).slots.some((slot) => slot.id === id)).toBe(false);
    expect(store.keychainEntry('openai')).toBeNull();
  });

  test('replacing it is refused once the deletion completes', async () => {
    const { store, id, box } = await deletionWaiting();
    const value = canaryKey();
    expect((await rejection(labeledKeys.replace(store, 'openai', id, value))).code).toBe('key_slot_changed');
    expect([...box.entries.values()]).not.toContain(value);
    const listed = await openai(store);
    expect(listed.slots.some((slot) => slot.id === id)).toBe(false);
    expect(listed.active).toBeNull();
  });

});
