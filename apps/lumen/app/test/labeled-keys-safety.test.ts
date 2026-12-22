// Named keys fail closed: a damaged list uses no key, list changes are checked under the
// key file lock, removals that fail or wait are reported, and each call carries the key
// chosen for its provider. Synthetic values only; the system keychain is never touched.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import { labeledKeys } from '../src/secrets/labeled-keys';
import { type Keychain, SecretStore } from '../src/secrets/store';
import { canaryKey, memoryKeychain, temporaryHome } from './helpers';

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

const slotsFile = (store: SecretStore) => join(store.dir, 'key-slots.json');
const openai = async (store: SecretStore) => (await store.status()).providers.find((item) => item.name === 'openai')!;

describe('a damaged list of keys', () => {
  test('uses no key at all, not the Default one, and says so', async () => {
    const store = new SecretStore(temporary.home, memoryKeychain());
    await store.set('openai', canaryKey());
    await labeledKeys.add(store, 'openai', 'Work', canaryKey());
    writeFileSync(slotsFile(store), '{"providers": [');
    expect((await rejection(store.get('openai'))).code).toBe('key_slots_damaged');
    expect((await rejection(store.has('openai'))).code).toBe('key_slots_damaged');
    const status = await store.status();
    expect(status.slots).toBe('damaged');
    expect(status.providers.every((provider) => provider.active === null && provider.slots.length === 0)).toBe(true);
    expect((await rejection(labeledKeys.add(store, 'openai', 'Other', canaryKey()))).code).toBe('key_slots_damaged');
    expect(readFileSync(slotsFile(store), 'utf8')).toBe('{"providers": [');
  });

  test('a key in use that is not listed counts as damage', async () => {
    const store = new SecretStore(temporary.home, memoryKeychain());
    writeFileSync(slotsFile(store), JSON.stringify({ providers: { openai: { active: 'abcdef12', slots: [{ id: 'default', label: '' }] } } }));
    expect((await rejection(store.get('openai'))).code).toBe('key_slots_damaged');
  });

  test('no call is sent while the list is damaged', async () => {
    const calls: string[] = [];
    const app = openApp(temporary.home, {
      keychain: memoryKeychain(),
      logsPath: ':memory:',
      fetch: async (input) => {
        calls.push(String(input));
        return new Response(null, { status: 500 });
      },
    });
    try {
      await app.secrets.set('openai', canaryKey());
      writeFileSync(slotsFile(app.secrets), 'not json');
      const run = app.generation.run({ collectionId: 'default-notes', provider: 'openai', instruction: 'x', count: 1 });
      await rejection(run);
      expect(calls).toEqual([]);
    } finally {
      app.close();
    }
  });
});

describe('changes to the list', () => {
  test('a write whose key in use is not listed is refused and nothing is written', async () => {
    const store = new SecretStore(temporary.home, memoryKeychain());
    await labeledKeys.add(store, 'openai', 'Work', canaryKey());
    const before = readFileSync(slotsFile(store), 'utf8');
    const refused = store.withKeyLock(async () => store.slots.update('openai', (current) => ({ ...current, active: 'abcdef12' })));
    expect((await rejection(refused)).code).toBe('key_slot_changed');
    expect(readFileSync(slotsFile(store), 'utf8')).toBe(before);
  });

  test('a failed activation leaves the saved key listed and removable', async () => {
    const store = new SecretStore(temporary.home, memoryKeychain());
    const update = store.slots.update.bind(store.slots);
    let writes = 0;
    store.slots.update = (name, change) => {
      if (++writes === 2) throw new Error('activation write failed');
      update(name, change);
    };
    await expect(labeledKeys.add(store, 'openai', 'Work', canaryKey())).rejects.toThrow('activation write failed');
    const listed = await openai(store);
    const saved = listed.slots.find((slot) => slot.label === 'Work')!;
    expect(saved.set).toBe(true);
    expect(listed.active).not.toBe(saved.id);
    expect(await store.get('openai')).toBeNull();
    await labeledKeys.remove(store, 'openai', saved.id);
    expect((await openai(store)).slots.some((slot) => slot.id === saved.id)).toBe(false);
  });

  test('the Default name is kept for the first key', async () => {
    const store = new SecretStore(temporary.home, memoryKeychain());
    for (const label of ['Default', 'default', 'Mặc định', 'Mặc định'.normalize('NFD')]) {
      expect((await rejection(labeledKeys.add(store, 'openai', label, canaryKey()))).code).toBe('invalid_key_label');
    }
  });

  test('a queued legacy save cannot recreate a removed named key', async () => {
    const box = memoryKeychain();
    let entered = () => {};
    let release = () => {};
    const removing = new Promise<void>((resolve) => { entered = resolve; });
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const store = new SecretStore(temporary.home, {
      ...box,
      delete: async (query) => {
        entered();
        await gate;
        return box.delete(query);
      },
    }, undefined, { waitMs: 5_000 });
    const { id } = await labeledKeys.add(store, 'openai', 'Work', canaryKey());
    const deletion = labeledKeys.remove(store, 'openai', id);
    await removing;
    const direct = rejection(store.set(`openai.${id}`, canaryKey()));
    const active = rejection(store.set('openai', canaryKey()));
    release();
    await deletion;
    expect((await direct).code).toBe('unknown_key');
    expect((await active).code).toBe('key_slot_changed');
    expect(box.entries.size).toBe(0);
    expect((await openai(store)).active).toBeNull();
  });

  test('choosing a key while it is being removed never leaves it chosen', async () => {
    const box = memoryKeychain();
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const gated: Keychain = { ...box, delete: async (query) => gate.then(() => box.delete(query)) };
    const store = new SecretStore(temporary.home, gated, undefined, { waitMs: 5_000 });
    const one = await labeledKeys.add(store, 'openai', 'One', canaryKey());
    const two = await labeledKeys.add(store, 'openai', 'Two', canaryKey());
    expect((await openai(store)).active).toBe(one.id);
    const removing = labeledKeys.remove(store, 'openai', one.id);
    await Bun.sleep(20);
    const choosing = labeledKeys.use(store, 'openai', one.id);
    await Bun.sleep(20);
    release();
    expect(await removing).toMatchObject({ keychainChecked: true });
    expect((await rejection(choosing)).code).toBe('key_slot_changed');
    const after = await openai(store);
    expect(after.active).toBeNull();
    expect(after.slots.map((slot) => slot.id)).toEqual(['default', two.id]);
    expect(await store.get('openai')).toBeNull();
  });

  test('a removal the keychain does not confirm stops using the key, keeps it listed and never picks another', async () => {
    const box = memoryKeychain();
    let locked = false;
    const flaky: Keychain = { ...box, delete: async (query) => (locked ? Promise.reject(new Error('locked')) : box.delete(query)) };
    const store = new SecretStore(temporary.home, flaky);
    const one = await labeledKeys.add(store, 'openai', 'One', canaryKey());
    await labeledKeys.add(store, 'openai', 'Two', canaryKey());
    locked = true;
    await rejection(labeledKeys.remove(store, 'openai', one.id));
    let listed = await openai(store);
    expect(listed.active).toBeNull();
    expect(listed.slots.find((slot) => slot.id === one.id)).toMatchObject({ pending: true, set: false });
    expect(listed.slots.find((slot) => slot.id === one.id)?.removal).toMatch(/^[0-9a-f]{16}$/);
    expect(await store.get('openai')).toBeNull();
    expect((await rejection(labeledKeys.use(store, 'openai', one.id))).code).toBe('key_not_set');
    locked = false;
    expect(await labeledKeys.remove(store, 'openai', one.id)).toMatchObject({ keychainChecked: true });
    listed = await openai(store);
    expect(listed.slots.some((slot) => slot.id === one.id)).toBe(false);
  });

  test('a removal refused before it begins changes nothing', async () => {
    const store = new SecretStore(temporary.home, memoryKeychain());
    const one = await labeledKeys.add(store, 'openai', 'One', canaryKey());
    const before = readFileSync(slotsFile(store), 'utf8');
    expect((await rejection(labeledKeys.remove(store, 'anthropic', one.id))).code).toBe('unknown_key');
    expect(readFileSync(slotsFile(store), 'utf8')).toBe(before);
    expect((await openai(store)).active).toBe(one.id);
  });
});

describe('which account a call is sent with', () => {
  test('each call carries the key chosen for its provider and no other', async () => {
    const seen: { url: string; auth: string | null; apiKey: string | null }[] = [];
    const app = openApp(temporary.home, {
      keychain: memoryKeychain(),
      logsPath: ':memory:',
      fetch: async (input, init) => {
        const headers = new Headers(input instanceof Request ? input.headers : init?.headers);
        seen.push({ url: String(input instanceof Request ? input.url : input), auth: headers.get('authorization'), apiKey: headers.get('x-api-key') });
        return new Response(null, { status: 500 });
      },
    });
    try {
      const legacy = canaryKey();
      const work = canaryKey();
      const course = canaryKey();
      const personal = canaryKey();
      await app.secrets.set('openai', legacy);
      const workKey = await labeledKeys.add(app.secrets, 'openai', 'Work', work);
      await labeledKeys.add(app.secrets, 'openai', 'Class', course);
      await labeledKeys.add(app.secrets, 'anthropic', 'Personal', personal);
      const run = (provider: string) =>
        rejection(app.generation.run({ collectionId: 'default-notes', provider, instruction: 'x', count: 1 }));

      await run('openai');
      expect(seen.at(-1)?.auth).toBe(`Bearer ${legacy}`);
      await labeledKeys.use(app.secrets, 'openai', workKey.id);
      await run('openai');
      expect(seen.at(-1)?.auth).toBe(`Bearer ${work}`);
      await run('anthropic');
      expect(seen.at(-1)?.apiKey).toBe(personal);
      const sent = JSON.stringify(seen);
      expect(sent).not.toContain(course);
      expect(seen.filter((call) => call.url.includes('anthropic')).every((call) => !JSON.stringify(call).includes(work))).toBe(true);
    } finally {
      app.close();
    }
  });
});
