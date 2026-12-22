// A retry command names one removal by its key and removal id, and finishes that removal
// only: never another key, never a key saved after it finished, never a newer removal of the
// same key. Text that names two saved keys is refused. An HTTP removal with no key in use says
// nothing was removed. In-process, with an in-memory keychain. Synthetic values only.
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { keysCommand, type ShowTerminal } from '../src/cli-keys';
import { openApp } from '../src/app';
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
  return { box, state, keychain, store: new SecretStore(temporary.home, keychain) };
}

const holds = (box: ReturnType<typeof memoryKeychain>, value: string) => [...box.entries.values()].includes(value);
const removalOf = (store: SecretStore, stored: string) => store.removals()?.get(stored)?.id as string;
const retry = (store: SecretStore, provider: string, id: string, removal: string) =>
  keysCommand(store, ['delete', provider, '--id', id, '--removal', removal]);

/** The Default key of openai, whose removal waited and was then finished by its retry command. */
async function defaultRemovedByRetry() {
  const lock = lockable();
  await lock.store.set('openai', canaryKey());
  lock.state.locked = true;
  const hint = (await rejection(keysCommand(lock.store, ['delete', 'openai']))).message;
  const first = removalOf(lock.store, 'openai');
  expect(hint).toContain(`bun run lumen keys delete openai --id default --removal ${first}`);
  lock.state.locked = false;
  await retry(lock.store, 'openai', 'default', first);
  expect(printed.at(-1)).toBe('Key deleted.');
  return { ...lock, first };
}

describe('a retry bound to one removal', () => {
  test('run again after the removal finished, never removes the Default key saved since', async () => {
    const { store, box, first } = await defaultRemovedByRetry();
    const replacement = canaryKey();
    await store.set('openai', replacement);
    await retry(store, 'openai', 'default', first);
    expect(printed.at(-1)).toBe('That removal is already finished. Nothing was changed.');
    expect(holds(box, replacement)).toBe(true);
    expect(await store.get('openai')).toBe(replacement);
  });

  test('repeating a finished retry changes nothing', async () => {
    const { store, box, first } = await defaultRemovedByRetry();
    const entries = [...box.entries];
    const slotsFile = join(store.dir, 'key-slots.json');
    const slotsNow = () => (existsSync(slotsFile) ? readFileSync(slotsFile, 'utf8') : null);
    const slots = slotsNow();
    for (let round = 0; round < 3; round += 1) {
      await retry(store, 'openai', 'default', first);
      expect(printed.at(-1)).toBe('That removal is already finished. Nothing was changed.');
    }
    expect([...box.entries]).toEqual(entries);
    expect(slotsNow()).toBe(slots);
    expect(store.removals()?.size).toBe(0);
  });

  test('a newer removal of the same key keeps waiting when an older retry is run', async () => {
    const { store, box, state, first } = await defaultRemovedByRetry();
    const replacement = canaryKey();
    await store.set('openai', replacement);
    state.locked = true;
    await rejection(keysCommand(store, ['delete', 'openai']));
    const second = removalOf(store, 'openai');
    expect(second).not.toBe(first);
    state.locked = false;
    expect((await rejection(retry(store, 'openai', 'default', first))).code).toBe('removal_changed');
    expect(removalOf(store, 'openai')).toBe(second);
    expect(holds(box, replacement)).toBe(true);
    await retry(store, 'openai', 'default', second);
    expect(printed.at(-1)).toBe('Key deleted.');
    expect(holds(box, replacement)).toBe(false);
  });

  test('finishes only a deletion: the cleanup of a replaced key is not touched', async () => {
    const { store, state } = lockable();
    const { id } = await labeledKeys.add(store, 'openai', 'Work', canaryKey());
    state.locked = true;
    await rejection(labeledKeys.replace(store, 'openai', id, canaryKey()));
    const cleanup = removalOf(store, `openai.${id}`);
    state.locked = false;
    expect((await rejection(retry(store, 'openai', id, cleanup))).code).toBe('removal_changed');
    expect(removalOf(store, `openai.${id}`)).toBe(cleanup);
    expect((await store.status()).providers.find((item) => item.name === 'openai')?.active).toBe(id);
  });

  test('a legitimate retry finishes the deletion of a named key, and the key leaves the list', async () => {
    const { store, state, box } = lockable();
    const value = canaryKey();
    const { id } = await labeledKeys.add(store, 'openai', 'Work', value);
    state.locked = true;
    const hint = (await rejection(keysCommand(store, ['delete', 'openai', 'Work']))).message;
    const removal = removalOf(store, `openai.${id}`);
    expect(hint).toContain(`bun run lumen keys delete openai --id ${id} --removal ${removal}`);
    state.locked = false;
    await retry(store, 'openai', id, removal);
    expect(printed.at(-1)).toBe('Key deleted.');
    expect(holds(box, value)).toBe(false);
    expect(store.slots.find('openai', id)).toBeNull();
    await retry(store, 'openai', id, removal);
    expect(printed.at(-1)).toBe('That removal is already finished. Nothing was changed.');
  });
});

describe('text that names more than one saved key', () => {
  async function twoMatching() {
    const { store, box } = lockable();
    const firstValue = canaryKey();
    const first = await labeledKeys.add(store, 'openai', 'One', firstValue);
    // A label that reads like the first key's id.
    const secondValue = canaryKey();
    const second = await labeledKeys.add(store, 'openai', first.id, secondValue);
    return { store, box, first, second, firstValue, secondValue };
  }

  test('is refused for delete, with the ids to choose from, and nothing is removed', async () => {
    const { store, box, first, second, firstValue, secondValue } = await twoMatching();
    const refused = await rejection(keysCommand(store, ['delete', 'openai', first.id]));
    expect(refused.code).toBe('usage');
    expect(refused.message).toContain(first.id);
    expect(refused.message).toContain(second.id);
    expect(holds(box, firstValue) && holds(box, secondValue)).toBe(true);
    await keysCommand(store, ['delete', 'openai', '--id', first.id]);
    expect(holds(box, firstValue)).toBe(false);
    expect(holds(box, secondValue)).toBe(true);
  });

  test('is refused for show before anything is asked or read', async () => {
    const { store, first } = await twoMatching();
    const asked: string[] = [];
    const io: ShowTerminal = { isTerminal: () => true, ask: async (label) => (asked.push(label), 'show'), write: () => {} };
    expect((await rejection(keysCommand(store, ['show', 'openai', first.id], io))).code).toBe('usage');
    expect(asked).toEqual([]);
  });
});

describe('removing over HTTP with no key in use', () => {
  test('answers that nothing was removed', async () => {
    const app = openApp(temporary.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
    try {
      const route = app.routes.find((item) => item.method === 'DELETE' && item.path === '/api/keys/:name')!;
      const call = () => route.handle({ params: { name: 'openai' }, query: new URLSearchParams(), body: {} });
      expect(await call()).toEqual({ keychainChecked: true, removed: false });
      await app.secrets.set('openai', canaryKey());
      expect(await call()).toEqual({ keychainChecked: true });
      expect(await app.secrets.get('openai')).toBeNull();
    } finally {
      app.close();
    }
  });
});
