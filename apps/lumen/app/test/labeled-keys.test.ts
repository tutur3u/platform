// Labeled keys: several named keys per provider, one in use, each stored like any
// other key. Synthetic values only; the system keychain is never touched.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { labeledKeys } from '../src/secrets/labeled-keys';
import { SecretStore } from '../src/secrets/store';
import { canaryKey, memoryKeychain, temporaryHome } from './helpers';

let temporary: ReturnType<typeof temporaryHome>;
let keychain: ReturnType<typeof memoryKeychain>;
let secrets: SecretStore;

beforeEach(() => {
  temporary = temporaryHome();
  keychain = memoryKeychain();
  secrets = new SecretStore(temporary.home, keychain);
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

const provider = async (name: string) => (await secrets.status()).providers.find((item) => item.name === name)!;

describe('labeled keys', () => {
  test('a key saved before labels keeps working and is listed as the first key', async () => {
    const legacy = canaryKey();
    await secrets.set('openai', legacy);
    expect(await secrets.get('openai')).toBe(legacy);
    const openai = await provider('openai');
    expect(openai.active).toBe('default');
    expect(openai.slots).toEqual([expect.objectContaining({ id: 'default', label: '', set: true, pending: false })]);
  });

  test('adding a key to a provider with one in use keeps the one in use', async () => {
    const legacy = canaryKey();
    const added = canaryKey();
    await secrets.set('openai', legacy);
    const { id } = await labeledKeys.add(secrets, 'openai', ' Work ', added);
    expect(await secrets.get('openai')).toBe(legacy);
    await labeledKeys.use(secrets, 'openai', id);
    expect(await secrets.get('openai')).toBe(added);
    const openai = await provider('openai');
    expect(openai.active).toBe(id);
    expect(openai.slots.map((slot) => slot.label)).toEqual(['', 'Work']);
  });

  test('the first key added to an empty provider is put in use', async () => {
    const added = canaryKey();
    const { id } = await labeledKeys.add(secrets, 'anthropic', 'Personal', added);
    expect((await provider('anthropic')).active).toBe(id);
    expect(await secrets.get('anthropic')).toBe(added);
  });

  test('a key is only used for the provider it was saved under', async () => {
    const { id } = await labeledKeys.add(secrets, 'google', 'Lab', canaryKey());
    expect((await rejection(labeledKeys.use(secrets, 'openai', id))).code).toBe('unknown_key');
    expect((await rejection(secrets.getStored(`openai.${id}`))).code).toBe('unknown_key');
    expect(await secrets.get('openai')).toBeNull();
  });

  test('removing the key in use leaves no key in use and never picks another', async () => {
    const first = await labeledKeys.add(secrets, 'openai', 'One', canaryKey());
    const second = await labeledKeys.add(secrets, 'openai', 'Two', canaryKey());
    await labeledKeys.use(secrets, 'openai', second.id);
    await labeledKeys.remove(secrets, 'openai', second.id);
    const openai = await provider('openai');
    expect(openai.active).toBeNull();
    expect(openai.slots.map((slot) => slot.id)).toEqual(['default', first.id]);
    expect(await secrets.get('openai')).toBeNull();
    expect(await secrets.has('openai')).toBe(false);
  });

  test('removing the first key while it is in use never falls back to an added key', async () => {
    await secrets.set('openai', canaryKey());
    await labeledKeys.add(secrets, 'openai', 'Spare', canaryKey());
    await labeledKeys.remove(secrets, 'openai', 'default');
    expect(await secrets.get('openai')).toBeNull();
    expect(await secrets.has('openai')).toBe(false);
  });

  test('labels are trimmed, bounded and unique per provider', async () => {
    await labeledKeys.add(secrets, 'openai', 'Work', canaryKey());
    expect((await rejection(labeledKeys.add(secrets, 'openai', 'work', canaryKey()))).code).toBe('invalid_key_label');
    expect((await rejection(labeledKeys.add(secrets, 'openai', '', canaryKey()))).code).toBe('invalid_key_label');
    expect((await rejection(labeledKeys.add(secrets, 'openai', 'x'.repeat(41), canaryKey()))).code).toBe('invalid_key_label');
    await labeledKeys.add(secrets, 'anthropic', 'Work', canaryKey());
  });

  test('a rejected value leaves no key behind', async () => {
    expect((await rejection(labeledKeys.add(secrets, 'openai', 'Bad', 'short'))).code).toBe('invalid_key');
    expect((await provider('openai')).slots.map((slot) => slot.id)).toEqual(['default']);
  });

  test('a failed keychain write leaves no key behind', async () => {
    const failing = new SecretStore(temporary.home, {
      ...keychain,
      set: async () => Promise.reject(new Error('locked')),
    });
    expect((await rejection(labeledKeys.add(failing, 'openai', 'Work', canaryKey()))).code).toBe('key_not_saved');
    expect((await provider('openai')).slots.map((slot) => slot.id)).toEqual(['default']);
  });

  test('replacing and renaming keep the key in use', async () => {
    const { id } = await labeledKeys.add(secrets, 'openai', 'Work', canaryKey());
    const replacement = canaryKey();
    await labeledKeys.replace(secrets, 'openai', id, replacement);
    await labeledKeys.rename(secrets, 'openai', id, 'Team');
    expect(await secrets.get('openai')).toBe(replacement);
    expect((await provider('openai')).slots.find((slot) => slot.id === id)?.label).toBe('Team');
  });

  test('a key that is not saved cannot be put in use', async () => {
    expect((await rejection(labeledKeys.use(secrets, 'openai', 'default'))).code).toBe('key_not_set');
  });

  test('the list of keys holds names only, never a value', async () => {
    const value = canaryKey();
    await labeledKeys.add(secrets, 'openai', 'Work', value);
    const record = readFileSync(join(secrets.dir, 'key-slots.json'), 'utf8');
    expect(record).not.toContain(value);
    expect(JSON.stringify(await secrets.status())).not.toContain(value);
  });

  test('each key keeps its own keychain entry under this folder', async () => {
    const { id } = await labeledKeys.add(secrets, 'openai', 'Work', canaryKey());
    const entry = secrets.keychainEntry(`openai.${id}`);
    expect(entry?.account.startsWith(`${secrets.homeId}:openai.${id}:`)).toBe(true);
    expect(keychain.entries.has(entry?.account ?? '')).toBe(true);
  });

  test('with the key file, a removal clears the key from the file', async () => {
    await secrets.useFile();
    const { id } = await labeledKeys.add(secrets, 'openai', 'Work', canaryKey());
    const result = await labeledKeys.remove(secrets, 'openai', id);
    expect(result.keychainChecked).toBe(true);
    const file = readFileSync(join(secrets.dir, 'secrets.json'), 'utf8');
    expect(file).not.toContain(`openai.${id}`);
  });

  test('legacy calls with a provider name act on the key in use', async () => {
    const first = await labeledKeys.add(secrets, 'openai', 'One', canaryKey());
    const replacement = canaryKey();
    await secrets.set('openai', replacement);
    expect(await secrets.getStored(`openai.${first.id}`)).toBe(replacement);
    await secrets.delete('openai');
    expect((await provider('openai')).active).toBeNull();
    // With none chosen, a legacy save goes to the first key and puts it in use.
    const legacy = canaryKey();
    await secrets.set('openai', legacy);
    expect((await provider('openai')).active).toBe('default');
    expect(await secrets.get('openai')).toBe(legacy);
  });
});
