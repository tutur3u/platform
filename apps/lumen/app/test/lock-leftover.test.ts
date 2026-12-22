import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import { buildAssets } from '../src/server/assets';
import { startServer, TOKEN_HEADER } from '../src/server/server';
import { newSessionToken } from '../src/server/token';
import { SECRETS, SecretStore } from '../src/secrets/store';
import { canaryKey, memoryKeychain, temporaryHome } from './helpers';

// A process that dies while it holds the key file lock leaves the lock behind. It
// must stop key changes only: starting up, collections and generation go on.
const temporary = temporaryHome();
const keychain = memoryKeychain();
const lock = join(temporary.home, 'secrets.json.lock');
const token = newSessionToken();
let app: ReturnType<typeof openApp>;
let server: ReturnType<typeof startServer>;
let base = '';
const kept = canaryKey();

beforeAll(async () => {
  // The user keeps keys in the file, and a crash left the lock behind.
  const before = new SecretStore(temporary.home, keychain);
  await before.useFile();
  await before.set('openai', kept);
  const dead = Bun.spawnSync(['true']).pid;
  writeFileSync(lock, JSON.stringify({ pid: dead, at: Date.now() - 3_600_000, nonce: 'left-by-a-crash' }), {
    mode: 0o600,
  });

  app = openApp(temporary.home, { keychain });
  server = startServer({ port: 0, token, routes: app.routes, assets: await buildAssets() });
  base = `http://127.0.0.1:${server.port}`;
});
afterAll(() => {
  server.stop(true);
  app.db.close();
  temporary.cleanup();
});

const call = (path: string, init: RequestInit = {}) =>
  fetch(`${base}${path}`, {
    ...init,
    headers: { [TOKEN_HEADER]: token, 'content-type': 'application/json' },
  });

describe('a lock left behind by a crash', () => {
  test('does not stop start-up, collections, or generation that needs no key', async () => {
    expect((await call('/')).status).toBe(200);
    const created = await call('/api/collections', {
      method: 'POST',
      body: JSON.stringify({ name: 'Books', fields: [{ key: 'title', label: 'Title', type: 'text' }] }),
    });
    expect(created.status).toBe(200);
    const { id } = (await created.json()) as { id: string };
    const generated = await call(`/api/collections/${id}/generate`, {
      method: 'POST',
      body: JSON.stringify({ provider: 'sample', instruction: 'more books', count: 3 }),
    });
    expect(generated.status).toBe(200);
    expect(app.store.listRecords(id).total).toBe(3);
  });

  test('does not stop reading which keys are set or using a saved key', async () => {
    const status = await call('/api/keys');
    expect(status.status).toBe(200);
    const body = (await status.json()) as { store: string; keys: { name: string; set: boolean }[] };
    expect(body.store).toBe('file');
    expect(body.keys.find((key) => key.name === 'openai')?.set).toBe(true);
    expect(await app.secrets.get('openai')).toBe(kept);
  });

  test('stops key changes, which fail closed with the lock named, and changes nothing', async () => {
    const impatient = new SecretStore(temporary.home, keychain, SECRETS, { waitMs: 100 });
    const failures: { code?: string; detail?: string }[] = [];
    for (const change of [
      () => impatient.set('google', canaryKey()),
      () => impatient.delete('openai'),
      async () => impatient.useKeychain(),
    ]) {
      try {
        await change();
      } catch (error) {
        failures.push(error as { code?: string; detail?: string });
      }
    }
    expect(failures.map((failure) => failure.code)).toEqual(['key_file_busy', 'key_file_busy', 'key_file_busy']);
    for (const failure of failures) {
      expect(failure.detail).toContain(lock);
      expect(failure.detail).toContain('Check first that no Lumen process is running');
    }
    expect(await app.secrets.get('openai')).toBe(kept);
    expect(keychain.entries.size).toBe(0);
  });
});
