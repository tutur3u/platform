import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import { PendingRemovals } from '../src/secrets/pending-removals';
import { homeId, type Keychain, SECRETS, SecretStore } from '../src/secrets/store';
import { canaryKey, keychainAccount, memoryKeychain, temporaryHome } from './helpers';

/**
 * A shared in-memory keychain whose calls can be made to fail, to apply a delete
 * and then fail (a process killed right after the keychain call), or to wait
 * until released.
 */
function controlledKeychain() {
  const inner = memoryKeychain();
  const state = { failing: false, deleteThenFail: false, gate: null as Promise<void> | null, deletes: 0 };
  const keychain: Keychain = {
    get: async (query) => {
      if (state.failing) throw new Error('keychain unavailable');
      return inner.get(query);
    },
    set: async (entry) => {
      if (state.failing) throw new Error('keychain unavailable');
      return inner.set(entry);
    },
    delete: async (query) => {
      state.deletes++;
      const gate = state.gate;
      state.gate = null;
      if (gate) await gate;
      if (state.failing) throw new Error('keychain unavailable');
      const result = await inner.delete(query);
      if (state.deleteThenFail) throw new Error('killed after the keychain delete');
      return result;
    },
  };
  return { state, keychain, entries: inner.entries };
}

async function rejection(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return error as { code?: string; message: string };
  }
  throw new Error('expected a rejection');
}

let temporary: ReturnType<typeof temporaryHome>;
let box: ReturnType<typeof controlledKeychain>;
const keyFile = () => join(temporary.home, 'secrets.json');
const fileKeys = (): Record<string, string> => JSON.parse(readFileSync(keyFile(), 'utf8'));
const removals = () => new PendingRemovals(temporary.home).entries();
const store = (options = {}) => new SecretStore(temporary.home, box.keychain, SECRETS, { waitMs: 200, ...options });

beforeEach(() => {
  temporary = temporaryHome();
  box = controlledKeychain();
});
afterEach(() => temporary.cleanup());

/** A file-store user whose key is also still in the keychain from before. */
async function fileUserWithKey() {
  const old = canaryKey();
  await store().set('openai', old);
  await store().useFile();
  await store().set('openai', old);
  expect([fileKeys().openai, box.entries.get(keychainAccount(temporary.home, 'openai'))]).toEqual([old, old]);
  return old;
}

describe('a removal interrupted at each step', () => {
  test('(a) after the record is written and before the key file is rewritten: the key stays unusable', async () => {
    const old = await fileUserWithKey();
    let killed = false;
    const dying = store({
      afterSnapshot: () => {
        if (killed) return;
        killed = true;
        throw new Error('killed before the key file was written');
      },
    });
    await rejection(dying.delete('openai'));
    expect(fileKeys().openai).toBe(old);
    expect(removals().get('openai')?.fileDone).toBe(false);

    // Restarted with the keychain locked: nothing uses the old key.
    box.state.failing = true;
    const app = openApp(temporary.home, { keychain: box.keychain });
    try {
      expect((await rejection(app.secrets.get('openai'))).code).toBe('key_removal_pending');
      expect(await app.secrets.has('openai')).toBe(false);
      const run = app.generation.run({ collectionId: 'default-notes', provider: 'openai', instruction: 'x', count: 1 });
      expect((await rejection(run)).code).toBe('key_removal_pending');
    } finally {
      app.db.close();
    }
    // The failed completion still took the key out of the file.
    expect(fileKeys()).not.toHaveProperty('openai');

    box.state.failing = false;
    expect(await store().get('openai')).toBeNull();
    expect([fileKeys(), box.entries.has(keychainAccount(temporary.home, 'openai')), removals().size]).toEqual([{}, false, 0]);
  });

  test('(a) the confirmed recovery in that state does not bring back the old file copy', async () => {
    await fileUserWithKey();
    box.entries.clear();
    let killed = false;
    const dying = store({
      afterSnapshot: () => {
        if (killed) return;
        killed = true;
        throw new Error('killed before the key file was written');
      },
    });
    await rejection(dying.delete('openai'));
    box.state.failing = true;
    await store().clearPendingRemoval('openai', removals().get('openai')?.id as string);
    expect(fileKeys()).not.toHaveProperty('openai');
    expect(await store().get('openai')).toBeNull();
    expect(removals().size).toBe(0);
  });

  test('(b) after the key file is rewritten and before the keychain delete', async () => {
    await fileUserWithKey();
    box.state.failing = true;
    expect(await store().delete('openai')).toMatchObject({ keychainChecked: false });
    expect(fileKeys()).not.toHaveProperty('openai');
    expect(removals().get('openai')?.fileDone).toBe(true);
    expect((await rejection(store().get('openai'))).code).toBe('key_removal_pending');
    expect(await store().has('openai')).toBe(false);

    box.state.failing = false;
    expect(await store().get('openai')).toBeNull();
    expect([fileKeys(), box.entries.has(keychainAccount(temporary.home, 'openai')), removals().size]).toEqual([{}, false, 0]);
  });

  test('(c) after the keychain delete and before the record is cleared', async () => {
    await fileUserWithKey();
    box.state.deleteThenFail = true;
    expect(await store().delete('openai')).toMatchObject({ keychainChecked: false });
    expect(box.entries.has(keychainAccount(temporary.home, 'openai'))).toBe(false);
    expect(removals().has('openai')).toBe(true);
    expect(await store().has('openai')).toBe(false);

    box.state.deleteThenFail = false;
    expect(await store().get('openai')).toBeNull();
    expect([fileKeys(), box.entries.has(keychainAccount(temporary.home, 'openai')), removals().size]).toEqual([{}, false, 0]);
  });
});

describe('each removal has its own identity', () => {
  test('ending or marking an older removal leaves a newer removal of the same key alone', async () => {
    const record = new PendingRemovals(temporary.home);
    const account = `${homeId(temporary.home)}:openai:0123456789abcdef`;
    const first = await record.begin('openai', account);
    const second = await record.begin('openai', account);
    expect(second).not.toBe(first);
    await record.markFileDone('openai', first);
    await record.finish('openai', first);
    expect(record.entries().get('openai')).toEqual({ id: second, fileDone: false, account });
    await record.finish('openai', second);
    expect(record.has('openai')).toBe(false);
    expect(readFileSync(join(temporary.home, 'key-removals.json'), 'utf8')).not.toContain('sk-');
  });

  test('a removal queued behind a delayed completion finds that generation ended, and calls the keychain no more', async () => {
    await store().set('openai', canaryKey());
    box.state.failing = true;
    await rejection(store().delete('openai'));
    box.state.failing = false;

    let release = () => {};
    box.state.gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const first = store().get('openai');
    // A second removal of the same key, whose keychain call would fail.
    let secondDeletes = 0;
    const failingBox = {
      ...box.keychain,
      delete: async () => {
        secondDeletes += 1;
        return Promise.reject(new Error('locked'));
      },
    };
    const second = new SecretStore(temporary.home, failingBox, SECRETS, { waitMs: 2000 }).delete('openai');
    second.catch(() => {});
    await Bun.sleep(20);
    release();
    expect(await first).toBeNull();
    // The first completion ended the key's only generation: nothing of it is left in the keychain,
    // so the second removal removes nothing and says so.
    expect(await second).toEqual({ keychainChecked: true, removed: false });
    expect(secondDeletes).toBe(0);
    expect(removals().has('openai')).toBe(false);
  });
});

describe('the key file lock covers whole key operations', () => {
  test('a delayed keychain delete from one completion never removes a key saved after another', async () => {
    await store().set('openai', canaryKey());
    box.state.failing = true;
    await rejection(store().delete('openai'));
    box.state.failing = false;

    let release = () => {};
    box.state.gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fresh = canaryKey();
    const slow = store({ waitMs: 2000 }).get('openai');
    const other = store({ waitMs: 2000 });
    const quick = (async () => {
      await other.get('openai');
      await other.set('openai', fresh);
    })();
    await Bun.sleep(20);
    release();
    await Promise.all([slow, quick]);
    expect(box.entries.get(keychainAccount(temporary.home, 'openai'))).toBe(fresh);
    expect(await store().get('openai')).toBe(fresh);
  });

  test('the key file lock is taken before the removal record, never after it', async () => {
    await store().set('openai', canaryKey());
    const lock = `${keyFile()}.lock`;
    writeFileSync(lock, JSON.stringify({ pid: process.pid, at: Date.now(), nonce: 'held' }), { mode: 0o600 });
    expect((await rejection(store({ waitMs: 60 }).delete('openai'))).code).toBe('key_file_busy');
    expect(existsSync(join(temporary.home, 'key-removals.json'))).toBe(false);
  });

  test('saving a key finishes an older removal under the lock it already holds', async () => {
    await store().set('openai', canaryKey());
    box.state.failing = true;
    await rejection(store().delete('openai'));
    box.state.failing = false;
    const fresh = canaryKey();
    // Without any waiting: taking its own lock a second time fails at once, on a slow computer too.
    await store({ waitMs: 0 }).set('openai', fresh);
    expect(await store().get('openai')).toBe(fresh);
    expect(removals().size).toBe(0);
  });

  test('the turn is given back when a key operation throws or rejects', async () => {
    await store().useFile();
    const throwing = store({
      afterSnapshot: () => {
        throw new Error('disk full');
      },
    });
    await rejection(throwing.set('openai', canaryKey()));
    await store().set('google', canaryKey());

    const rm = () => import('node:fs').then((fs) => fs.rmSync(keyFile()));
    await rm();
    box.state.failing = true;
    expect((await rejection(store().set('openai', canaryKey()))).code).toBe('key_not_saved');
    box.state.failing = false;
    await store().set('openai', canaryKey());
    expect(box.entries.has(keychainAccount(temporary.home, 'openai'))).toBe(true);
  });

  test('while an awaited key change holds the lock, reads go on and a store switch waits its turn', async () => {
    await fileUserWithKey();
    const other = canaryKey();
    await store().set('google', other);
    let release!: () => void;
    box.state.gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    // Long enough for a busy computer. Blocking instead of waiting in line would take all of it.
    const patient = { waitMs: 20_000 };
    const held = store(patient);
    const removing = held.delete('openai');
    await Bun.sleep(20);
    // A store switch in the same process waits behind the awaited holder, without blocking.
    let switched = false;
    const started = performance.now();
    const switching = store(patient)
      .useKeychain()
      .then(() => {
        switched = true;
      });
    await Bun.sleep(20);
    expect(performance.now() - started).toBeLessThan(10_000);
    expect(switched).toBe(false);
    // Reads take no lock: they see the last saved file.
    expect(await held.get('google')).toBe(other);
    expect((await store().status()).keys.filter((key) => key.set).map((key) => key.name)).toEqual(['google']);
    release();
    expect(await removing).toEqual({ keychainChecked: true });
    await switching;
    expect(existsSync(join(temporary.home, 'secrets.json'))).toBe(false);
    await store().useFile();
    expect(fileKeys()).toEqual({});
  });

  test('a keychain call that never ends blocks only key changes, and those fail closed', async () => {
    const hung: Keychain = { ...memoryKeychain(), delete: () => new Promise(() => {}) };
    const app = openApp(temporary.home, { keychain: hung });
    try {
      await app.secrets.set('openai', canaryKey());
      void app.secrets.delete('openai').catch(() => {});
      await Bun.sleep(20);
      const collection = app.store.createCollection({
        name: 'Still works',
        fields: [{ key: 'title_1', label: 'Title', type: 'text' }],
      });
      const result = await app.generation.run({
        collectionId: collection.id,
        provider: 'sample',
        instruction: 'x',
        count: 2,
      });
      expect(result.records).toHaveLength(2);
      const started = Date.now();
      // The wait is for a key change of this process, so it is named as one.
      expect((await rejection(app.secrets.set('google', canaryKey()))).code).toBe('key_change_running');
      expect(Date.now() - started).toBeLessThan(8000);
    } finally {
      app.db.close();
    }
  }, 15_000);
});

describe('a confirmed recovery covers one removal', () => {
  test('a recovery confirmed for one removal never ends a newer removal it waited behind', async () => {
    const inner = memoryKeychain();
    let deletes = 0;
    let unavailable = true;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const keychain: Keychain = {
      get: inner.get,
      set: inner.set,
      delete: async (query) => {
        deletes++;
        if (unavailable) throw new Error('keychain unavailable');
        // The second delete finishes removal A once released; the third, removal B, fails.
        if (deletes === 2) await gate;
        if (deletes >= 3) throw new Error('keychain unavailable');
        return inner.delete(query);
      },
    };
    const open = () => new SecretStore(temporary.home, keychain, SECRETS, { waitMs: 20_000 });
    await open().set('openai', canaryKey());
    expect((await rejection(open().delete('openai'))).code).toBe('keychain_unavailable');
    // The user reads removal A's id and truthfully confirms that no keychain copy is left.
    const confirmedId = (await open().status()).keys.find((key) => key.name === 'openai')?.removal as string;
    expect(confirmedId).toMatch(/^[0-9a-f]{16}$/);

    unavailable = false;
    const finishingA = open().get('openai');
    await Bun.sleep(20);
    // Waiting in line behind it: a replacement, removal B whose keychain delete fails, then the recovery.
    const replacement = canaryKey();
    const saving = open().set('openai', replacement);
    const removingB = open().delete('openai');
    const recovering = open().clearPendingRemoval('openai', confirmedId);
    release();
    expect(await finishingA).toBeNull();
    await saving;
    expect((await rejection(removingB)).code).toBe('keychain_unavailable');

    expect((await rejection(recovering)).code).toBe('removal_changed');
    const waiting = removals().get('openai');
    expect(waiting?.id).not.toBe(confirmedId);
    // Removal B still fences the replacement, which stays in the keychain.
    expect((await rejection(open().get('openai'))).code).toBe('key_removal_pending');
    expect([...inner.entries.values()]).toEqual([replacement]);
  });

  test('a confirmation for another removal is refused before either store is touched', async () => {
    const key = await fileUserWithKey();
    // Removal B, stopped before the key file was rewritten.
    const waiting = await new PendingRemovals(temporary.home).begin('openai', keychainAccount(temporary.home, 'openai'));
    const before = [readFileSync(keyFile(), 'utf8'), readFileSync(join(temporary.home, 'key-removals.json'), 'utf8')];
    const deletesBefore = box.state.deletes;
    expect((await rejection(store().clearPendingRemoval('openai', '0123456789abcdef'))).code).toBe('removal_changed');
    expect([readFileSync(keyFile(), 'utf8'), readFileSync(join(temporary.home, 'key-removals.json'), 'utf8')]).toEqual(
      before
    );
    expect(fileKeys().openai).toBe(key);
    expect(box.state.deletes).toBe(deletesBefore);
    await store().clearPendingRemoval('openai', waiting);
    expect(fileKeys()).not.toHaveProperty('openai');
  });
});
