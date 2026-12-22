// What a removal reports comes from the removal itself, under the key file lock: `removed:
// false` only when neither store held a key, the usual answer when one was removed or its
// removal waits. A deletion retry is printed only for a waiting deletion, never for the cleanup
// of a replaced key or a failed save's leftover. In-memory keychain, synthetic values only.
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { openApp } from '../src/app';
import { LumenError } from '../src/errors';
import { keysCommand } from '../src/cli-keys';
import { removalPending } from '../src/secrets/pending-removals';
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

function flaky() {
  const box = memoryKeychain();
  const state = { locked: false, saving: true };
  const keychain: Keychain = {
    ...box,
    set: async (entry) => (state.saving ? box.set(entry) : Promise.reject(new Error('refused'))),
    delete: async (query) => (state.locked ? Promise.reject(new Error('locked')) : box.delete(query)),
  };
  return { box, state, keychain };
}

function withApp<T>(keychain: Keychain, run: (app: ReturnType<typeof openApp>, remove: () => Promise<unknown>) => Promise<T>) {
  const app = openApp(temporary.home, { keychain, logsPath: ':memory:' });
  const route = app.routes.find((item) => item.method === 'DELETE' && item.path === '/api/keys/:name')!;
  const remove = async () => route.handle({ params: { name: 'openai' }, query: new URLSearchParams(), body: {} });
  return run(app, remove).finally(() => app.close());
}

describe('the answer of an HTTP removal', () => {
  test('with the key file chosen but empty, a key still in the keychain is removed and reported as such', async () => {
    const { box, keychain } = flaky();
    await withApp(keychain, async (app, remove) => {
      await app.secrets.set('openai', canaryKey());
      await app.secrets.useFile();
      expect(box.entries.size).toBe(1);
      expect(await remove()).toEqual({ keychainChecked: true });
      expect(box.entries.size).toBe(0);
    });
  });

  test('a key in the key file is removed and reported as such', async () => {
    const { keychain } = flaky();
    await withApp(keychain, async (app, remove) => {
      await app.secrets.useFile();
      await app.secrets.set('openai', canaryKey());
      expect(await remove()).toEqual({ keychainChecked: true });
      expect(await app.secrets.get('openai')).toBeNull();
    });
  });

  for (const store of ['keychain', 'file'] as const) {
    test(`with no key saved (${store}), says nothing was removed, each time`, async () => {
      const { keychain } = flaky();
      await withApp(keychain, async (app, remove) => {
        if (store === 'file') await app.secrets.useFile();
        expect(await remove()).toEqual({ keychainChecked: true, removed: false });
        expect(await remove()).toEqual({ keychainChecked: true, removed: false });
      });
    });
  }

  test('a removal that waits keeps its answer, with no claim that nothing was removed', async () => {
    const { state, keychain } = flaky();
    await withApp(keychain, async (app, remove) => {
      await app.secrets.set('openai', canaryKey());
      await app.secrets.useFile();
      state.locked = true;
      const answer = (await remove()) as Record<string, unknown>;
      expect(answer).toEqual({ keychainChecked: false, removal: app.secrets.removals()?.get('openai')?.id });
    });
  });
});

describe('lumen keys delete reports what the removal did', () => {
  test('an empty file and pending keychain deletion make no file claim and retain the original retry', async () => {
    const { state, keychain } = flaky();
    const store = new SecretStore(temporary.home, keychain);
    await store.set('openai', canaryKey());
    await store.useFile();
    state.locked = true;
    const remove = store.delete.bind(store);
    let original: string | undefined;
    store.delete = async (name) => {
      const result = await remove(name);
      original = result.removal;
      state.locked = false;
      await store.retryDeletion('openai', original!);
      await store.set('openai', canaryKey());
      return result;
    };
    await keysCommand(store, ['delete', 'openai']);
    expect(original).toBeTruthy();
    expect(printed.at(-1)).not.toContain('deleted from the file');
    expect(printed.at(-1)).toContain(`delete openai --id default --removal ${original}`);
  });

  test('with no removal known to wait, only the status is pointed to, never a delete command', async () => {
    const store = new SecretStore(temporary.home, memoryKeychain());
    await store.set('openai', canaryKey());
    // A result that names no removal, with none recorded: nothing says which removal to retry.
    store.delete = async () => ({ keychainChecked: false });
    await keysCommand(store, ['delete', 'openai']);
    expect(printed.at(-1)).toContain('Check the current status with: bun run lumen keys');
    expect(printed.at(-1)).not.toContain('lumen keys delete');
    expect(printed.at(-1)).not.toContain('deleted from the file');
  });

  for (const metadata of ['missing', 'unreadable']) {
    for (const retry of [false, true]) {
      test(`a thrown pending error with ${metadata} metadata gives only status guidance (retry=${retry})`, async () => {
        const store = new SecretStore(temporary.home, memoryKeychain());
        store.removals = () => metadata === 'missing' ? new Map() : null;
        const fail = async (): Promise<never> => { throw removalPending(); };
        store.delete = fail;
        store.retryDeletion = fail;
        const args = retry ? ['--id', 'default', '--removal', '0123456789abcdef'] : [];
        const error = (await rejection(keysCommand(store, ['delete', 'openai', ...args]))) as { code?: string; detail?: string };
        expect(error.code).toBe('key_removal_pending');
        expect(error.detail).toBe('The keychain did not confirm the removal. Check the current status with: bun run lumen keys');
      });
    }
  }

  for (const retry of [false, true]) {
    test(`a thrown pending error with a waiting deletion names only its exact commands (retry=${retry})`, async () => {
      const store = new SecretStore(temporary.home, memoryKeychain());
      const id = '0123456789abcdef';
      store.removals = () => new Map([['openai', { id, account: 'x', fileDone: true } as never]]);
      const fail = async (): Promise<never> => {
        throw removalPending();
      };
      store.delete = fail;
      store.retryDeletion = fail;
      const args = retry ? ['--id', 'default', '--removal', id] : [];
      const error = (await rejection(keysCommand(store, ['delete', 'openai', ...args]))) as { detail?: string };
      expect(error.detail).toContain(`bun run lumen keys delete openai --id default --removal ${id}`);
      expect(error.detail).toContain(`clear-pending openai --removal ${id} --yes-no-keychain-copy`);
      expect(error.detail).not.toContain('<name>');
      expect(error.detail).not.toContain('<id>');
    });
  }

  test('a retry hint keeps the removal id it was given when the record changes while it is written', async () => {
    const store = new SecretStore(temporary.home, memoryKeychain());
    const given = '0123456789abcdef';
    const later = 'fedcba9876543210';
    let reads = 0;
    store.removals = () => new Map([['openai', { id: reads++ === 0 ? given : later, account: 'x', fileDone: true } as never]]);
    store.retryDeletion = async (): Promise<never> => {
      throw removalPending();
    };
    const error = (await rejection(keysCommand(store, ['delete', 'openai', '--id', 'default', '--removal', given]))) as { detail?: string };
    expect(error.detail).toContain(`--removal ${given}`);
    expect(error.detail).not.toContain(later);
    // The hint was formed from one read of the record.
    expect(reads).toBe(1);
  });

  for (const kind of ['retired', 'restore'] as const) {
    test(`a busy retry for a ${kind} cleanup never suggests deletion or clearing`, async () => {
      const { state, keychain } = flaky();
      const store = new SecretStore(temporary.home, keychain);
      const { id } = await labeledKeys.add(store, 'openai', 'Work', canaryKey());
      state.locked = true;
      state.saving = kind !== 'restore';
      await rejection(labeledKeys.replace(store, 'openai', id, canaryKey()));
      const stored = `openai.${id}`;
      const removal = store.removals()?.get(stored)?.id as string;
      expect(store.waitingKind(stored, removal)).toBe(kind);
      store.retryDeletion = async () => {
        throw new LumenError('key_file_busy', 503, 'Busy');
      };
      const result = await rejection(keysCommand(store, ['delete', 'openai', '--id', id, '--removal', removal]));
      expect(result.code).toBe('key_file_busy');
      expect(result.message).not.toContain('lumen keys');
      expect(store.removals()?.get(stored)?.id).toBe(removal);
    });
  }

  for (const kind of ['retired', 'restore'] as const) {
    test(`a pending error for a retry naming a ${kind} cleanup reports the cleanup alone`, async () => {
      const { state, keychain } = flaky();
      const store = new SecretStore(temporary.home, keychain);
      const { id } = await labeledKeys.add(store, 'openai', 'Work', canaryKey());
      state.locked = true;
      state.saving = kind !== 'restore';
      await rejection(labeledKeys.replace(store, 'openai', id, canaryKey()));
      const stored = `openai.${id}`;
      const removal = store.removals()?.get(stored)?.id as string;
      expect(store.waitingKind(stored, removal)).toBe(kind);
      store.retryDeletion = async (): Promise<never> => {
        throw removalPending();
      };
      const error = (await rejection(keysCommand(store, ['delete', 'openai', '--id', id, '--removal', removal]))) as { code?: string; detail?: string };
      expect(error.code).toBe('key_removal_pending');
      expect(error.detail).toBe(
        'Cleanup of an earlier entry is pending. The current key was not removed. Unlock the keychain and check ' +
          'the key status before deciding whether to delete it.'
      );
      expect(store.removals()?.get(stored)?.id).toBe(removal);
    });
  }

  describe('a busy key file lock', () => {
    const busy = async (): Promise<never> => {
      throw new LumenError('key_file_busy', 503, 'Busy');
    };

    test('a retry of a waiting deletion keeps its reason and names that deletion exactly', async () => {
      const { state, keychain } = flaky();
      const store = new SecretStore(temporary.home, keychain);
      const { id } = await labeledKeys.add(store, 'openai', 'Work', canaryKey());
      state.locked = true;
      await rejection(labeledKeys.remove(store, 'openai', id));
      const removal = store.removals()?.get(`openai.${id}`)?.id as string;
      store.retryDeletion = busy;
      const error = (await rejection(keysCommand(store, ['delete', 'openai', '--id', id, '--removal', removal]))) as { code?: string; detail?: string };
      expect(error.code).toBe('key_file_busy');
      expect(error.detail).toContain('Busy');
      expect(error.detail).toContain(`bun run lumen keys delete openai --id ${id} --removal ${removal}`);
      expect(error.detail).toContain(`clear-pending openai.${id} --removal ${removal}`);
    });

    test('a retry naming another removal id than the one waiting gets no command', async () => {
      const { state, keychain } = flaky();
      const store = new SecretStore(temporary.home, keychain);
      const { id } = await labeledKeys.add(store, 'openai', 'Work', canaryKey());
      state.locked = true;
      await rejection(labeledKeys.remove(store, 'openai', id));
      const other = '0123456789abcdef';
      expect(store.removals()?.get(`openai.${id}`)?.id).not.toBe(other);
      store.retryDeletion = busy;
      const error = await rejection(keysCommand(store, ['delete', 'openai', '--id', id, '--removal', other]));
      expect(error.code).toBe('key_file_busy');
      expect(error.message).not.toContain('lumen keys');
    });

    test('a removal of a key whose earlier entry is being cleaned keeps its reason and offers no command', async () => {
      const { state, keychain } = flaky();
      const store = new SecretStore(temporary.home, keychain);
      const { id } = await labeledKeys.add(store, 'openai', 'Work', canaryKey());
      state.locked = true;
      await rejection(labeledKeys.replace(store, 'openai', id, canaryKey()));
      expect(store.waitingKind(`openai.${id}`)).toBe('retired');
      store.delete = busy;
      const error = (await rejection(keysCommand(store, ['delete', 'openai']))) as { code?: string; detail?: string };
      expect(error.code).toBe('key_file_busy');
      expect(error.detail).toContain('Busy');
      expect(error.detail).toContain('Cleanup of an earlier entry is pending');
      expect(error.detail).not.toContain('lumen keys');
    });

    test('a removal with nothing waiting is reported as it is', async () => {
      const store = new SecretStore(temporary.home, memoryKeychain());
      await store.set('openai', canaryKey());
      store.delete = busy;
      const error = await rejection(keysCommand(store, ['delete', 'openai']));
      expect(error.message).toBe('key_file_busy: Busy');
    });
  });

  test('a key slot with nothing saved says nothing was removed', async () => {
    const store = new SecretStore(temporary.home, memoryKeychain());
    await keysCommand(store, ['delete', 'openai']);
    expect(printed.at(-1)).toBe('No key was saved there, so nothing was removed.');
  });

  test('the cleanup of a replaced key gets no deletion retry, and a retry by its id is refused as it is', async () => {
    const { state, keychain } = flaky();
    const store = new SecretStore(temporary.home, keychain);
    const { id } = await labeledKeys.add(store, 'openai', 'Work', canaryKey());
    state.locked = true;
    await rejection(labeledKeys.replace(store, 'openai', id, canaryKey()));
    const cleanup = store.removals()?.get(`openai.${id}`)?.id as string;
    expect(store.waitingKind(`openai.${id}`)).toBe('retired');

    const failed = await rejection(keysCommand(store, ['delete', 'openai', '--id', id]));
    expect(failed.message).not.toContain(`delete openai --id ${id} --removal`);
    expect(failed.message).not.toContain('lumen keys delete');
    expect(failed.message).toContain('Cleanup of an earlier entry');
    expect(failed.message).toContain('The current key was not removed');
    expect(failed.message).not.toContain('bun run lumen keys');

    const refused = await rejection(keysCommand(store, ['delete', 'openai', '--id', id, '--removal', cleanup]));
    expect(refused.code).toBe('removal_changed');
    expect(refused.message).not.toContain('--removal');
    expect(store.removals()?.get(`openai.${id}`)?.id).toBe(cleanup);
  });

  test("a failed save's leftover gets no deletion retry", async () => {
    const { state, keychain } = flaky();
    const store = new SecretStore(temporary.home, keychain);
    const { id } = await labeledKeys.add(store, 'openai', 'Work', canaryKey());
    state.saving = false;
    state.locked = true;
    await rejection(labeledKeys.replace(store, 'openai', id, canaryKey()));
    const leftover = store.removals()?.get(`openai.${id}`)?.id as string;
    expect(store.waitingKind(`openai.${id}`)).toBe('restore');

    const failed = await rejection(keysCommand(store, ['delete', 'openai', '--id', id]));
    expect(failed.message).not.toContain(`delete openai --id ${id} --removal`);
    expect(failed.message).toContain('The current key was not removed');
    expect(failed.message).not.toContain('bun run lumen keys');
    expect((await rejection(keysCommand(store, ['delete', 'openai', '--id', id, '--removal', leftover]))).code).toBe('removal_changed');
  });

  test('a waiting deletion still gets its bound retry', async () => {
    const { state, keychain } = flaky();
    const store = new SecretStore(temporary.home, keychain);
    const { id } = await labeledKeys.add(store, 'openai', 'Work', canaryKey());
    state.locked = true;
    const failed = await rejection(keysCommand(store, ['delete', 'openai', '--id', id]));
    const removal = store.removals()?.get(`openai.${id}`)?.id as string;
    expect(store.waitingKind(`openai.${id}`)).toBe('deletion');
    expect(failed.message).toContain(`bun run lumen keys delete openai --id ${id} --removal ${removal}`);
  });
});
