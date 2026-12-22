// `lumen keys delete` acts on one exact key. While the deletion of a key waits, a removal
// by provider name is refused, never reported done and never moved to another key, and
// every hint names the exact key and removal id. In-process, with an in-memory keychain
// whose deletes can be made to fail. Synthetic values only.
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { keysCommand } from '../src/cli-keys';
import { labeledKeys } from '../src/secrets/labeled-keys';
import { type Keychain, SecretStore } from '../src/secrets/store';
import { canaryKey, memoryKeychain, temporaryHome } from './helpers';

let temporary: ReturnType<typeof temporaryHome>;
let printed: string[];
let log: ReturnType<typeof spyOn>;
beforeEach(() => {
  temporary = temporaryHome();
  printed = [];
  log = spyOn(console, 'log').mockImplementation((...parts: unknown[]) => void printed.push(parts.join(' ')));
});
afterEach(() => {
  log.mockRestore();
  temporary.cleanup();
});

async function rejection(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return error as { code?: string; message: string };
  }
  throw new Error(`expected a rejection, printed: ${printed.join(' | ')}`);
}

function lockable() {
  const box = memoryKeychain();
  const state = { locked: false };
  const keychain: Keychain = { ...box, delete: async (query) => (state.locked ? Promise.reject(new Error('locked')) : box.delete(query)) };
  return { box, state, store: new SecretStore(temporary.home, keychain) };
}

const openai = async (store: SecretStore) => (await store.status()).providers.find((item) => item.name === 'openai')!;
const removalOf = (store: SecretStore, stored: string) => store.removals()?.get(stored)?.id as string;
const holds = (box: ReturnType<typeof memoryKeychain>, value: string) => [...box.entries.values()].includes(value);

describe('removing a key by provider name while a deletion waits', () => {
  test('names the exact key and removal id, and a retry by provider is refused, not reported done', async () => {
    const { box, state, store } = lockable();
    const value = canaryKey();
    const { id } = await labeledKeys.add(store, 'openai', 'Work', value);
    state.locked = true;
    const hint = (await rejection(keysCommand(store, ['delete', 'openai']))).message;
    const removal = removalOf(store, `openai.${id}`);
    expect(removal).toMatch(/^[0-9a-f]{16}$/);
    expect(hint).toContain(`bun run lumen keys delete openai --id ${id} --removal ${removal}`);
    expect(hint).toContain(`bun run lumen keys clear-pending openai.${id} --removal ${removal} --yes-no-keychain-copy`);
    expect(hint).not.toContain(value);

    printed.length = 0;
    const retry = await rejection(keysCommand(store, ['delete', 'openai']));
    expect(retry.code).toBe('key_removal_other');
    expect(retry.message).toContain(`bun run lumen keys delete openai --id ${id} --removal ${removal}`);
    expect(retry.message).toContain(`clear-pending openai.${id} --removal ${removal}`);
    expect(printed.join('\n')).not.toContain('Key deleted.');

    state.locked = false;
    await keysCommand(store, ['delete', 'openai', id]);
    expect(printed.at(-1)).toBe('Key deleted.');
    expect(holds(box, value)).toBe(false);
    expect((await openai(store)).slots.some((slot) => slot.id === id)).toBe(false);

    // Resolved: nothing is waiting and no key is in use, which is said, not reported as a removal.
    await keysCommand(store, ['delete', 'openai']);
    expect(printed.at(-1)).toContain('No openai key is in use, so nothing was removed');
  });

  test('a retry by provider never removes a different key put in use meanwhile', async () => {
    const { box, state, store } = lockable();
    const first = await labeledKeys.add(store, 'openai', 'One', canaryKey());
    const otherValue = canaryKey();
    const other = await labeledKeys.add(store, 'openai', 'Two', otherValue);
    state.locked = true;
    await rejection(keysCommand(store, ['delete', 'openai']));
    state.locked = false;
    await labeledKeys.use(store, 'openai', other.id);
    expect((await rejection(keysCommand(store, ['delete', 'openai']))).code).toBe('key_removal_other');
    expect((await rejection(store.delete('openai'))).code).toBe('key_removal_other');
    expect(holds(box, otherValue)).toBe(true);
    expect((await openai(store)).active).toBe(other.id);
    expect(store.removals()?.has(`openai.${first.id}`)).toBe(true);
  });

  test('with several deletions waiting, each is listed by its exact key, and each is finished by name', async () => {
    const { box, state, store } = lockable();
    const one = await labeledKeys.add(store, 'openai', 'One', canaryKey());
    const two = await labeledKeys.add(store, 'openai', 'Two', canaryKey());
    state.locked = true;
    await rejection(labeledKeys.remove(store, 'openai', one.id));
    await rejection(labeledKeys.remove(store, 'openai', two.id));
    const ids = [one.id, two.id].map((id) => ({ id, removal: removalOf(store, `openai.${id}`) }));

    await keysCommand(store, []);
    const listed = printed.join('\n');
    for (const { id, removal } of ids) {
      expect(listed).toContain(`removal not finished (removal ${removal})`);
      expect(listed).toContain(`bun run lumen keys clear-pending openai.${id} --removal ${removal} --yes-no-keychain-copy`);
    }
    const refused = await rejection(keysCommand(store, ['delete', 'openai']));
    for (const { id, removal } of ids) {
      expect(refused.message).toContain(`bun run lumen keys delete openai --id ${id} --removal ${removal}`);
      expect(refused.message).toContain(`clear-pending openai.${id} --removal ${removal}`);
    }

    // One is ended without the keychain, the other is retried by its exact key.
    await keysCommand(store, ['clear-pending', `openai.${one.id}`, '--removal', ids[0]!.removal, '--yes-no-keychain-copy']);
    state.locked = false;
    await keysCommand(store, ['delete', 'openai', 'Two']);
    expect(printed.at(-1)).toBe('Key deleted.');
    expect(store.removals()?.size).toBe(0);
    const after = await openai(store);
    expect(after.slots.map((slot) => slot.id)).toEqual(['default']);
    expect([...box.entries.keys()].some((account) => account.includes(`openai.${two.id}`))).toBe(false);
  });

  test('the Default key can be named too, and its own waiting removal is retried by provider name', async () => {
    const { box, state, store } = lockable();
    const legacy = canaryKey();
    await store.set('openai', legacy);
    state.locked = true;
    const hint = (await rejection(keysCommand(store, ['delete', 'openai', 'Default']))).message;
    const removal = removalOf(store, 'openai');
    expect(hint).toContain(`bun run lumen keys delete openai --id default --removal ${removal}`);
    expect(hint).toContain(`clear-pending openai --removal ${removal}`);
    state.locked = false;
    await keysCommand(store, ['delete', 'openai']);
    expect(printed.at(-1)).toBe('Key deleted.');
    expect(holds(box, legacy)).toBe(false);
  });
});
