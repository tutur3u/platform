// Which work may hold the key file lock across a keychain call. Only a removal's
// keychain delete and a save's keychain write run under it; a keychain read never
// does, so reading keys, provider readiness, generation and meta leave the lock
// free while the keychain hangs. A wait behind a key change of this process says
// so (key_change_running); a lock held otherwise keeps key_file_busy with its path.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import { LumenError } from '../src/errors';
import { type Keychain, SECRETS, SecretStore } from '../src/secrets/store';
import { canaryKey, keychainAccount, temporaryHome } from './helpers';

let temporary: ReturnType<typeof temporaryHome>;
beforeEach(() => {
  temporary = temporaryHome();
});
afterEach(() => temporary.cleanup());

const lockFile = () => join(temporary.home, 'secrets.json.lock');
const recordFile = () => join(temporary.home, 'key-removals.json');

/** A keychain whose reads, writes or deletes can be made to fail or to hang until released. */
function gatedKeychain() {
  const entries = new Map<string, string>();
  const mode = { get: 'ok', set: 'ok', delete: 'ok' } as Record<'get' | 'set' | 'delete', 'ok' | 'fail' | 'hang'>;
  const deletes: string[] = [];
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const gate = async (call: 'get' | 'set' | 'delete') => {
    if (mode[call] === 'fail') throw new Error('keychain refused');
    if (mode[call] === 'hang') await held;
  };
  const keychain: Keychain = {
    get: async ({ name }) => {
      await gate('get');
      return entries.get(name) ?? null;
    },
    set: async ({ name, value }) => {
      await gate('set');
      entries.set(name, value);
    },
    delete: async ({ name }) => {
      deletes.push(name);
      await gate('delete');
      return entries.delete(name);
    },
  };
  return { keychain, entries, mode, deletes, release: () => release() };
}

async function codeOf(work: Promise<unknown>) {
  try {
    await work;
  } catch (error) {
    return error instanceof LumenError ? error : new LumenError(String(error), 500);
  }
  throw new Error('expected a rejection');
}

const store = (keychain: Keychain, waitMs = 200) => new SecretStore(temporary.home, keychain, SECRETS, { waitMs });

describe('no keychain read runs under the key file lock', () => {
  /** Saves a key, then opens the folder afresh so the key has not been read yet, and makes reads hang. */
  async function hungRead() {
    const box = gatedKeychain();
    await store(box.keychain).set('openai', canaryKey());
    box.mode.get = 'hang';
    return box;
  }

  /** While `reading` hangs on the keychain, the lock is free: no lock file, and another change goes through. */
  async function lockFreeDuring(box: ReturnType<typeof gatedKeychain>, reading: Promise<unknown>) {
    void reading.catch(() => {});
    await Bun.sleep(30);
    expect(existsSync(lockFile())).toBe(false);
    await store(box.keychain).set('google', canaryKey());
    box.release();
    await reading.catch(() => {});
  }

  test('reading a key', async () => {
    const box = await hungRead();
    await lockFreeDuring(box, store(box.keychain).get('openai'));
  });

  test('asking whether a key is set', async () => {
    const box = await hungRead();
    await lockFreeDuring(box, store(box.keychain).has('openai'));
  });

  test('listing which keys are set', async () => {
    const box = await hungRead();
    await lockFreeDuring(box, store(box.keychain).status());
  });

  test('provider readiness and meta', async () => {
    const box = await hungRead();
    const app = openApp(temporary.home, { keychain: box.keychain, readiness: { readyCheckMs: 5_000 } });
    try {
      await lockFreeDuring(box, app.generation.providers());
    } finally {
      app.db.close();
    }
  });

  test('a paid generation getting its key', async () => {
    const box = await hungRead();
    const sent: string[] = [];
    const app = openApp(temporary.home, {
      keychain: box.keychain,
      readiness: { readinessMs: 5_000 },
      // Nothing leaves this machine: a request the run sends once its key arrives is answered here.
      fetch: async (input) => {
        sent.push(String(input));
        return new Response(null, { status: 500 });
      },
    });
    try {
      const collection = app.store.createCollection({
        name: 'Lock',
        fields: [{ key: 'title_1', label: 'Title', type: 'text' }],
      });
      await lockFreeDuring(
        box,
        app.generation.run({ collectionId: collection.id, provider: 'openai', instruction: 'x', count: 1 })
      );
      expect(sent.every((url) => url.startsWith('https://api.openai.com/'))).toBe(true);
    } finally {
      app.db.close();
    }
  });
});

describe('the holders of the key file lock across a keychain call', () => {
  /** What a key change of this process that waits behind a running one is told: never a key, path or account. */
  function expectChangeRunning(error: LumenError, key: string) {
    expect(error.code).toBe('key_change_running');
    expect(error.status).toBe(503);
    expect(error.message).toContain('still running');
    for (const hidden of [key, temporary.home, keychainAccount(temporary.home, 'openai'), '/']) {
      expect(error.message).not.toContain(hidden);
    }
  }

  test('a save holds it while its keychain write waits, and others get key_change_running with nothing private', async () => {
    const box = gatedKeychain();
    box.mode.set = 'hang';
    const key = canaryKey();
    const saving = store(box.keychain).set('openai', key);
    await Bun.sleep(30);
    expect(existsSync(lockFile())).toBe(true);
    for (const change of [() => store(box.keychain).set('google', canaryKey()), () => store(box.keychain).useFile()]) {
      expectChangeRunning(await codeOf(change()), key);
    }
    box.release();
    await saving;
    expect(existsSync(lockFile())).toBe(false);
    expect(box.entries.get(keychainAccount(temporary.home, 'openai'))).toBe(key);
  });

  test('a removal holds it while its keychain delete waits, and others get key_change_running with nothing private', async () => {
    const box = gatedKeychain();
    const key = canaryKey();
    await store(box.keychain).set('openai', key);
    box.mode.delete = 'hang';
    const removing = store(box.keychain).delete('openai');
    await Bun.sleep(30);
    expect(existsSync(lockFile())).toBe(true);
    for (const change of [
      () => store(box.keychain).set('google', canaryKey()),
      () => store(box.keychain).delete('google'),
      () => store(box.keychain).useFile(),
    ]) {
      expectChangeRunning(await codeOf(change()), key);
    }
    box.release();
    expect(await removing).toEqual({ keychainChecked: true });
  });

  test('a resumed removal holds it while its keychain delete waits, and others get key_change_running', async () => {
    const box = gatedKeychain();
    const key = canaryKey();
    await store(box.keychain).set('openai', key);
    box.mode.delete = 'fail';
    await codeOf(store(box.keychain).delete('openai'));
    box.mode.delete = 'hang';
    // Reading the key resumes its pending removal first, under the lock.
    const resuming = store(box.keychain).get('openai');
    await Bun.sleep(30);
    expect(existsSync(lockFile())).toBe(true);
    expectChangeRunning(await codeOf(store(box.keychain).set('google', canaryKey())), key);
    box.release();
    expect(await resuming).toBeNull();
    expect(existsSync(lockFile())).toBe(false);
  });

  test('a lock held by another process, with no key change of this process running, is key_file_busy naming the lock', async () => {
    const box = gatedKeychain();
    writeFileSync(lockFile(), JSON.stringify({ pid: process.pid, at: Date.now(), nonce: 'planted' }), { mode: 0o600 });
    const error = await codeOf(store(box.keychain).set('google', canaryKey()));
    expect(error.code).toBe('key_file_busy');
    expect(error.message).toContain(lockFile());
  });
});

describe('a removal whose keychain delete was running when Lumen stopped', () => {
  /** A removal left pending with its lock behind, as a crash during the keychain delete leaves it. */
  async function crashedDuringDelete() {
    const box = gatedKeychain();
    const key = canaryKey();
    await store(box.keychain).set('openai', key);
    const account = keychainAccount(temporary.home, 'openai');
    box.mode.delete = 'fail';
    await codeOf(store(box.keychain).delete('openai'));
    box.mode.delete = 'ok';
    box.deletes.length = 0;
    const dead = Bun.spawnSync(['true']).pid;
    writeFileSync(lockFile(), JSON.stringify({ pid: dead, at: Date.now(), nonce: 'left-by-a-crash' }), {
      mode: 0o600,
    });
    // Another data folder's entry for the same key name, which must never be touched.
    box.entries.set(`${'0'.repeat(16)}:openai`, canaryKey());
    return { box, key, account, record: readFileSync(recordFile(), 'utf8') };
  }

  test('(a) a restart with the lock left and the removal pending fails closed with key_file_busy', async () => {
    const { box, key, account, record } = await crashedDuringDelete();
    const restarted = store(box.keychain, 100);
    for (const change of [() => restarted.get('openai'), () => restarted.set('openai', canaryKey())]) {
      const error = await codeOf(change());
      expect(error.code).toBe('key_file_busy');
      expect(error.message).toContain(lockFile());
    }
    expect(await restarted.has('openai')).toBe(false);
    expect(box.deletes).toEqual([]);
    expect(box.entries.get(account)).toBe(key);
    expect(readFileSync(recordFile(), 'utf8')).toBe(record);
  });

  test('(b) after the lock is removed by hand, a restart resumes the removal and deletes only the recorded entry', async () => {
    const { box, account } = await crashedDuringDelete();
    rmSync(lockFile());
    const restarted = store(box.keychain);
    expect(await restarted.get('openai')).toBeNull();
    expect(box.deletes).toEqual([account]);
    expect(box.entries.has(account)).toBe(false);
    expect(box.entries.has(`${'0'.repeat(16)}:openai`)).toBe(true);
    expect(JSON.parse(readFileSync(recordFile(), 'utf8'))).toEqual({ removals: [] });
    expect(existsSync(lockFile())).toBe(false);
  });
});
