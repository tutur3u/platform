// A paid run gets its key before it takes the generation slot, within a bound and
// with the request's cancellation, and the provider list never waits on the
// keychain. Bun.secrets runs in this process and a call to it cannot be
// cancelled: a hung keychain call goes on and keeps the key file lock it runs
// under, while the run, the slot and every other request are released.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import { LumenError } from '../src/errors';
import { dispatch, type Route } from '../src/server/router';
import type { Keychain } from '../src/secrets/store';
import { canaryKey, temporaryHome } from './helpers';

let temporary: ReturnType<typeof temporaryHome>;
beforeEach(() => {
  temporary = temporaryHome();
});
afterEach(() => temporary.cleanup());

/** A keychain whose reads or deletes can be made to fail or to hang until released. */
function controlledKeychain() {
  const entries = new Map<string, string>();
  const state = { get: 'ok' as 'ok' | 'hang', delete: 'ok' as 'ok' | 'fail' | 'hang', deletes: 0 };
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const keychain: Keychain = {
    get: async ({ name }) => {
      if (state.get === 'hang') await held;
      return entries.get(name) ?? null;
    },
    set: async ({ name, value }) => void entries.set(name, value),
    delete: async ({ name }) => {
      state.deletes += 1;
      if (state.delete === 'fail') throw new Error('keychain refused');
      if (state.delete === 'hang') await held;
      return entries.delete(name);
    },
  };
  return { keychain, entries, state, release };
}

function call(routes: Route[], method: Route['method'], path: string, params = {}, body = {}) {
  const route = routes.find((item) => item.method === method && item.path === path);
  if (!route) throw new Error(`no route ${method} ${path}`);
  return (async () => route.handle({ params, query: new URLSearchParams(), body }))();
}

const within = <T>(work: Promise<T>, ms: number) =>
  Promise.race([work, Bun.sleep(ms).then(() => Promise.reject(new Error(`no answer within ${ms} ms`)))]);

const errorCode = (work: Promise<unknown>) =>
  work.then(
    () => 'resolved',
    (error) => (error instanceof LumenError ? error.code : String(error))
  );

/** An app whose `openai` removal waits on a keychain delete that hangs. */
async function removalWithHungDelete(readinessMs = 300) {
  const control = controlledKeychain();
  const app = openApp(temporary.home, { keychain: control.keychain, readiness: { readinessMs, readyCheckMs: 100 } });
  await app.secrets.set('openai', canaryKey());
  control.state.delete = 'fail';
  await expect(app.secrets.delete('openai')).rejects.toThrow('keychain_unavailable');
  control.state.delete = 'hang';
  const collection = app.store.createCollection({
    name: 'Readiness',
    fields: [{ key: 'title_1', label: 'Title', type: 'text' }],
  });
  return { app, control, collection };
}

const paid = () => ({ provider: 'openai', instruction: 'x', count: 1, locale: 'en' });

test('a paid run waiting on a hung keychain delete never makes a sample run busy, and gives up with key_unavailable', async () => {
  const { app, control, collection } = await removalWithHungDelete();
  try {
    const running = errorCode(
      call(app.routes, 'POST', '/api/collections/:id/generate', { id: collection.id }, paid())
    );
    await Bun.sleep(50);
    expect(control.state.deletes).toBe(2);
    // While the paid run waits: sample generation, collections and meta all answer.
    const sample = await within(
      call(
        app.routes,
        'POST',
        '/api/collections/:id/generate',
        { id: collection.id },
        { provider: 'sample', instruction: 'x', count: 2 }
      ),
      2_000
    );
    expect((sample as { records: unknown[] }).records).toHaveLength(2);
    expect(await within(call(app.routes, 'GET', '/api/collections'), 2_000)).toBeArray();
    await within(call(app.routes, 'GET', '/api/meta'), 2_000);

    expect(await within(running, 2_000)).toBe('key_unavailable');
    // The slot is free again, and the failure is logged by code.
    const again = await call(
      app.routes,
      'POST',
      '/api/collections/:id/generate',
      { id: collection.id },
      { provider: 'sample', instruction: 'x', count: 1 }
    );
    expect((again as { records: unknown[] }).records).toHaveLength(1);
    const logged = app.db.query('SELECT provider, error FROM generations ORDER BY rowid').all();
    expect(logged).toContainEqual({ provider: 'openai', error: 'key_unavailable' });

    // The keychain delete still runs and keeps the key file lock, so the removal
    // is never reported done or undone behind its back.
    expect(existsSync(join(temporary.home, 'secrets.json.lock'))).toBe(true);
    control.release();
    await Bun.sleep(50);
    expect(existsSync(join(temporary.home, 'secrets.json.lock'))).toBe(false);
    expect(control.entries.size).toBe(0);
    expect(await app.secrets.has('openai')).toBe(false);
  } finally {
    control.release();
    app.db.close();
  }
}, 20_000);

test('a paid run that waits on the keychain gives up as soon as its request is cancelled', async () => {
  const { app, control, collection } = await removalWithHungDelete(10_000);
  try {
    const cancel = new AbortController();
    const started = performance.now();
    // Through the router, which hands the request's own signal to the route.
    const request = new Request(`http://127.0.0.1/api/collections/${collection.id}/generate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(paid()),
      signal: cancel.signal,
    });
    const running = errorCode(dispatch(app.routes, request));
    await Bun.sleep(50);
    cancel.abort();
    expect(await within(running, 1_000)).toBe('key_unavailable');
    expect(performance.now() - started).toBeLessThan(1_000);
  } finally {
    control.release();
    app.db.close();
  }
}, 20_000);

test('a paid run gives up with key_unavailable at the bound when nothing cancels it', async () => {
  const { app, control, collection } = await removalWithHungDelete(10_000);
  try {
    const started = performance.now();
    const running = errorCode(
      call(app.routes, 'POST', '/api/collections/:id/generate', { id: collection.id }, paid())
    );
    expect(await within(running, 12_000)).toBe('key_unavailable');
    const waited = performance.now() - started;
    expect(waited).toBeGreaterThan(9_500);
    expect(waited).toBeLessThan(11_500);
  } finally {
    control.release();
    app.db.close();
  }
}, 20_000);

test('meta answers within its bound while a keychain read hangs, and reports the provider as still being checked', async () => {
  const control = controlledKeychain();
  const first = openApp(temporary.home, { keychain: control.keychain });
  await first.secrets.set('openai', canaryKey());
  first.db.close();
  // A fresh start has not read the key yet; the read now waits, as on a keychain prompt.
  control.state.get = 'hang';
  const app = openApp(temporary.home, { keychain: control.keychain, readiness: { readyCheckMs: 100 } });
  try {
    const meta = (await within(call(app.routes, 'GET', '/api/meta'), 1_000)) as {
      providers: { id: string; ready: boolean; checking: boolean }[];
    };
    expect(meta.providers.find((item) => item.id === 'openai')).toMatchObject({ ready: false, checking: true });
    expect(meta.providers.find((item) => item.id === 'sample')).toMatchObject({ ready: true, checking: false });
    control.release();
    await Bun.sleep(20);
    const later = (await call(app.routes, 'GET', '/api/meta')) as typeof meta;
    expect(later.providers.find((item) => item.id === 'openai')).toMatchObject({ ready: true, checking: false });
  } finally {
    control.release();
    app.db.close();
  }
}, 20_000);

describe('readiness checks while a keychain read hangs', () => {
  /** A key saved by an earlier start, and a fresh start whose keychain reads of that key wait until released. */
  async function hungStart() {
    const entries = new Map<string, string>();
    const reads: string[] = [];
    let hang = false;
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const keychain: Keychain = {
      get: async ({ name }) => {
        reads.push(name);
        if (hang && name.includes(':openai:')) await held;
        return entries.get(name) ?? null;
      },
      set: async ({ name, value }) => void entries.set(name, value),
      delete: async ({ name }) => entries.delete(name),
    };
    const first = openApp(temporary.home, { keychain });
    await first.secrets.set('openai', canaryKey());
    first.db.close();
    hang = true;
    reads.length = 0;
    const app = openApp(temporary.home, { keychain, readiness: { readyCheckMs: 50 } });
    const openaiReads = () => reads.filter((name) => name.includes(':openai:')).length;
    return { app, release: () => release(), openaiReads };
  }

  type Meta = { providers: { id: string; ready: boolean; checking: boolean }[] };
  const provider = (meta: Meta, id: string) => meta.providers.find((item) => item.id === id);

  test('repeated meta calls join the one read in flight instead of starting another', async () => {
    const { app, release, openaiReads } = await hungStart();
    try {
      for (let poll = 0; poll < 5; poll += 1) {
        const meta = (await within(call(app.routes, 'GET', '/api/meta'), 1_000)) as Meta;
        expect(provider(meta, 'openai')).toMatchObject({ ready: false, checking: true });
        // Another provider is never held up by this one's check.
        expect(provider(meta, 'anthropic')).toMatchObject({ ready: false, checking: false });
        await Bun.sleep(20);
      }
      expect(openaiReads()).toBe(1);
      release();
      await Bun.sleep(20);
      const answered = (await call(app.routes, 'GET', '/api/meta')) as Meta;
      expect(provider(answered, 'openai')).toMatchObject({ ready: true, checking: false });
      expect(openaiReads()).toBe(1);
    } finally {
      release();
      app.db.close();
    }
  });

  test('a settled check is not kept: a later change of the key is seen by the next call', async () => {
    const { app, release } = await hungStart();
    try {
      release();
      const ready = (await call(app.routes, 'GET', '/api/meta')) as Meta;
      expect(provider(ready, 'openai')?.ready).toBe(true);
      await app.secrets.delete('openai');
      const removed = (await call(app.routes, 'GET', '/api/meta')) as Meta;
      expect(provider(removed, 'openai')).toMatchObject({ ready: false, checking: false });
    } finally {
      release();
      app.db.close();
    }
  });
});
