import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SECRETS, SecretStore } from '../src/secrets/store';
import { canaryKey, memoryKeychain, temporaryHome } from './helpers';

let temporary: ReturnType<typeof temporaryHome>;
let keychain: ReturnType<typeof memoryKeychain>;
let file = '';

beforeEach(() => {
  temporary = temporaryHome();
  keychain = memoryKeychain();
  file = join(temporary.home, 'secrets.json');
});
afterEach(() => temporary.cleanup());

const contents = () => JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>;

async function settle(promise: Promise<unknown>) {
  try {
    await promise;
    return { ok: true as const };
  } catch (error) {
    return { ok: false as const, code: (error as { code?: string }).code };
  }
}

describe('two writers on one key file', () => {
  test('a removal that lands between another writer reading and writing is not undone', async () => {
    const removed = canaryKey();
    const saved = canaryKey();
    await new SecretStore(temporary.home, keychain).useFile();
    await new SecretStore(temporary.home, keychain).set('openai', removed);

    // The CLI removes a key while the running app has already read the file.
    const cli = new SecretStore(temporary.home, keychain, SECRETS, { waitMs: 5000 });
    let removal: Promise<unknown> = Promise.resolve();
    const app = new SecretStore(temporary.home, keychain, SECRETS, {
      afterSnapshot: () => {
        removal = cli.delete('openai');
      },
    });
    await app.set('google', saved);
    const outcome = await settle(removal);

    // Whatever the removal reported, the file must agree with it.
    const keys = contents();
    expect(keys.google).toBe(saved);
    if (outcome.ok) expect(keys).not.toHaveProperty('openai');
    // In one process, key changes wait their turn: the removal runs after the save.
    expect(outcome).toEqual({ ok: true });
    expect(keys).toEqual({ google: saved });
  });

  test('writers in separate processes are serialized: the removal waits and sees the new key', async () => {
    const removed = canaryKey();
    const saved = canaryKey();
    const store = new SecretStore(temporary.home, keychain);
    await store.useFile();
    await store.set('openai', removed);

    const ready = join(temporary.home, 'child-ready');
    const child = Bun.spawn(
      [process.execPath, 'test/fixtures/hold-and-set.ts', temporary.home, 'google', saved, ready, '400'],
      { stdout: 'pipe', stderr: 'pipe', cwd: join(import.meta.dir, '..') }
    );
    const deadline = Date.now() + 10_000;
    while (!existsSync(ready) && Date.now() < deadline) await Bun.sleep(5);
    expect(existsSync(ready)).toBe(true);

    // The child has read the file and not yet written it.
    await store.delete('openai');
    expect(await child.exited).toBe(0);
    expect(contents()).toEqual({ google: saved });
  });
});
