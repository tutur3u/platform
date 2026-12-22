// The server waits for a key lock held by another process without blocking, so
// every other request goes on while a key change waits its turn.
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import type { Route } from '../src/server/router';
import { canaryKey, memoryKeychain, temporaryHome } from './helpers';

let temporary: ReturnType<typeof temporaryHome>;
beforeEach(() => {
  temporary = temporaryHome();
});
afterEach(() => temporary.cleanup());

/** A lock as another Lumen process holding it would leave it. */
const plant = (lock: string) =>
  writeFileSync(lock, JSON.stringify({ pid: process.pid, at: Date.now(), nonce: 'planted' }), { mode: 0o600 });

function call(routes: Route[], method: Route['method'], path: string, params: Record<string, string>, body = {}) {
  const route = routes.find((item) => item.method === method && item.path === path);
  if (!route) throw new Error(`no route ${method} ${path}`);
  // Started like a request: whatever the handler does before it first awaits runs now.
  return (async () => route.handle({ params, query: new URLSearchParams(), body }))();
}

/** Runs `pending` and, meanwhile, ordinary work; returns whether that work finished first. */
async function otherWorkFinishesFirst(app: ReturnType<typeof openApp>, pending: Promise<unknown>) {
  let settled = false;
  void pending.then(
    () => {
      settled = true;
    },
    () => {
      settled = true;
    }
  );
  await Bun.sleep(20);
  const collection = app.store.createCollection({
    name: 'Goes on',
    fields: [{ key: 'title_1', label: 'Title', type: 'text' }],
  });
  const result = await app.generation.run({
    collectionId: collection.id,
    provider: 'sample',
    instruction: 'x',
    count: 2,
  });
  expect(result.records).toHaveLength(2);
  return !settled;
}

test('switching the key store waits for the key file lock without holding up other requests', async () => {
  const app = openApp(temporary.home, { keychain: memoryKeychain() });
  try {
    const lock = join(temporary.home, 'secrets.json.lock');
    plant(lock);
    const switching = call(app.routes, 'PUT', '/api/key-store', {}, { store: 'file' });
    expect(await otherWorkFinishesFirst(app, switching)).toBe(true);
    rmSync(lock);
    expect(await switching).toEqual({ ok: true });
    expect(app.secrets.backend).toBe('file');
  } finally {
    app.db.close();
  }
}, 20_000);

test('a removal waits for the removal record lock without holding up other requests', async () => {
  const keychain = memoryKeychain();
  const app = openApp(temporary.home, { keychain });
  try {
    await app.secrets.set('openai', canaryKey());
    const lock = join(temporary.home, 'key-removals.json.lock');
    plant(lock);
    const removing = call(app.routes, 'DELETE', '/api/keys/:name', { name: 'openai' });
    expect(await otherWorkFinishesFirst(app, removing)).toBe(true);
    rmSync(lock);
    expect(await removing).toEqual({ keychainChecked: true });
    expect(keychain.entries.size).toBe(0);
  } finally {
    app.db.close();
  }
}, 20_000);
