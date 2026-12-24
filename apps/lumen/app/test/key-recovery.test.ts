import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { keysCommand } from '../src/cli-keys';
import { KeyGenerations, newGeneration } from '../src/secrets/generations';
import { removalPending } from '../src/secrets/pending-removals';
import { type Keychain, SECRETS, SecretStore } from '../src/secrets/store';
import { en } from '../src/ui/i18n/en';
import { vi } from '../src/ui/i18n/vi';
import { pendingNotice } from '../src/ui/key-removal';
import { canaryKey, temporaryHome } from './helpers';

/** A computer with no usable keychain, such as a headless server. */
const noKeychain: Keychain = {
  get: async () => {
    throw new Error('no keychain');
  },
  set: async () => {
    throw new Error('no keychain');
  },
  delete: async () => {
    throw new Error('no keychain');
  },
};

async function rejection(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return error as { code?: string; message: string };
  }
  throw new Error('expected a rejection');
}

const CONFIRM = '--yes-no-keychain-copy';
const COMMAND = `keys clear-pending <name> --removal <id> ${CONFIRM}`;
let temporary: ReturnType<typeof temporaryHome>;
let store: SecretStore;
let printed: string[];
const record = () => readFileSync(join(temporary.home, 'key-removals.json'), 'utf8');
const entries = () => JSON.parse(record()).removals as { name: string; id: string }[];
const names = () => entries().map((entry) => entry.name);
const idOf = (name: string) => entries().find((entry) => entry.name === name)?.id as string;
/** The confirmed recovery for the removal of `name` that is waiting now. */
const confirm = (name: string, id = idOf(name)) => ['clear-pending', name, '--removal', id, CONFIRM];

beforeEach(async () => {
  temporary = temporaryHome();
  store = new SecretStore(temporary.home, noKeychain, undefined, { waitMs: 50 });
  await store.useFile();
  // Each key was saved in the keychain once, before it stopped working: removing it
  // must delete that generation, which this computer cannot do.
  const generations = new KeyGenerations(temporary.home);
  for (const { name } of SECRETS) generations.set(name, newGeneration());
  printed = [];
  spyOn(console, 'log').mockImplementation((line: unknown) => void printed.push(String(line)));
});
afterEach(() => {
  mock.restore();
  temporary.cleanup();
});

describe('a removal on a computer with no usable keychain', () => {
  test('the key can be used again only after the confirmed recovery, which ends that one removal', async () => {
    await store.set('openai', canaryKey());
    await store.set('anthropic', canaryKey());
    await keysCommand(store, ['delete', 'openai']);
    expect(printed.at(-1)).toContain(`keys clear-pending openai --removal ${idOf('openai')} ${CONFIRM}`);
    expect(await store.delete('anthropic')).toMatchObject({ keychainChecked: false });
    expect(names()).toEqual(['anthropic', 'openai']);

    const fresh = canaryKey();
    // No key is saved while the removal is unfinished, so finishing it later can never delete a newer key.
    const refused = await rejection(store.set('openai', fresh));
    expect([refused.code, refused.message.includes(COMMAND)]).toEqual([
      'key_removal_pending',
      true,
    ]);
    expect((await rejection(store.get('openai'))).code).toBe('key_removal_pending');
    expect(await store.has('openai')).toBe(false);
    // Removing it again cannot end the removal: the keychain is never reached.
    expect(await store.delete('openai')).toMatchObject({ keychainChecked: false });
    expect((await rejection(store.get('openai'))).code).toBe('key_removal_pending');

    await keysCommand(store, confirm('openai'));
    await store.set('openai', fresh);
    expect(await store.get('openai')).toBe(fresh);
    expect(names()).toEqual(['anthropic']);
    expect((await rejection(store.get('anthropic'))).code).toBe('key_removal_pending');
    expect((await store.status()).keys.map((key) => [key.name, key.pending])).toEqual([
      ['openai', false],
      ['anthropic', true],
      ['google', false],
      ['tuturuuu-ai', false],
      ['firecrawl', false],
    ]);
  });

  test('the recovery needs the confirmation, a pending name it knows, the key file lock and the record lock', async () => {
    await store.set('openai', canaryKey());
    await store.delete('openai');
    const before = record();

    const unconfirmed = await rejection(keysCommand(store, ['clear-pending', 'openai']));
    expect(unconfirmed.code).toBe('usage');
    expect(unconfirmed.message).toContain(`keys clear-pending openai --removal <id> ${CONFIRM}`);
    expect((await rejection(keysCommand(store, ['clear-pending', 'openai', '--yes']))).code).toBe('usage');
    // The confirmation names one removal: without its id it is not accepted.
    expect((await rejection(keysCommand(store, ['clear-pending', 'openai', CONFIRM]))).code).toBe('usage');
    expect((await rejection(keysCommand(store, ['clear-pending', 'openai', '--removal', 'abc', CONFIRM]))).code).toBe(
      'usage'
    );
    // The right id alone is not the confirmation: the last word must be exactly it.
    for (const last of ['--yes', '--yes-no-keychain-copy=1', '--YES-NO-KEYCHAIN-COPY', '']) {
      const run = keysCommand(store, ['clear-pending', 'openai', '--removal', idOf('openai'), last]);
      expect([last, (await rejection(run)).code]).toEqual([last, 'usage']);
    }
    expect(record()).toBe(before);
    expect((await rejection(keysCommand(store, confirm('google', idOf('openai'))))).code).toBe('removal_not_pending');
    expect((await rejection(keysCommand(store, confirm('nope', idOf('openai'))))).code).toBe('unknown_key');
    expect((await rejection(keysCommand(store, confirm('openai', '0123456789abcdef')))).code).toBe('removal_changed');
    expect(record()).toBe(before);

    const lock = join(temporary.home, 'key-removals.json.lock');
    writeFileSync(lock, JSON.stringify({ pid: process.pid, at: Date.now(), nonce: 'held' }), { mode: 0o600 });
    expect((await rejection(keysCommand(store, confirm('openai')))).code).toBe('key_file_busy');
    expect(record()).toBe(before);
    rmSync(lock);

    // The recovery is a key change: it waits for the key file lock like a save or a delete.
    const keyLock = join(temporary.home, 'secrets.json.lock');
    writeFileSync(keyLock, JSON.stringify({ pid: process.pid, at: Date.now(), nonce: 'held' }), { mode: 0o600 });
    expect((await rejection(keysCommand(store, confirm('openai')))).code).toBe('key_file_busy');
    expect(record()).toBe(before);
    expect(printed.some((line) => line.startsWith('Removal ended'))).toBe(false);
  });
});

test('the error and Settings name the recovery, in English and Vietnamese, while a removal is not finished', () => {
  expect(removalPending().message).toContain(COMMAND);
  for (const messages of [en, vi]) {
    for (const key of ['error.key_removal_pending', 'keys.removalPending'] as const) {
      expect(messages[key]).toContain(COMMAND);
    }
  }
  expect(en['keys.removing']).toBe('Removal not finished');
  expect(pendingNotice({ keys: [{ pending: false }, { pending: true }] })).toBe('keys.removalPending');
  expect(pendingNotice({ keys: [{ pending: false }] })).toBeNull();
  expect(pendingNotice(null)).toBeNull();
});
