import { afterEach, expect, test } from 'bun:test';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import { checkout } from '../src/cli-instance';
import type { System } from '../src/desktop/install';
import { desktopOperation, type DesktopRunner } from '../src/desktop/runtime';
import { prepareDesktopNotice } from '../src/server/desktop-routes';
import { startServer, TOKEN_HEADER } from '../src/server/server';
import { newSessionToken } from '../src/server/token';
import { memoryKeychain, temporaryHome } from './helpers';

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const clean of cleanups.splice(0).reverse()) clean();
});

function fixture(runner?: DesktopRunner) {
  const { home, cleanup } = temporaryHome();
  cleanups.push(cleanup);
  const spec = { repo: checkout, bun: process.execPath, home, port: 4856, keychainOff: true };
  const directory = join(home, 'Apps');
  const name = 'com.tuturuuu.Lumen.desktop';
  const target = join(directory, name);
  const calls: string[] = [];
  const system: System = {
    directory, platform: 'linux',
    run: args => args[0] === 'xdg-mime' && existsSync(target) ? name : '',
    windows: () => { throw new Error('unexpected Windows tool'); },
  };
  const token = newSessionToken();
  const desktop: DesktopRunner = action => {
    calls.push(action);
    return runner ? runner(action) : desktopOperation(system, spec, action);
  };
  const offline = async () => new Response(null, { status: 503 });
  const options = { keychain: memoryKeychain(), logsPath: ':memory:', desktop, localFetch: offline, fetch: offline };
  const start = () => {
    const app = openApp(home, options);
    const server = startServer({ port: 0, token, assets: {}, routes: app.routes });
    return { app, server };
  };
  let current = start();
  function stop() {
    current.server.stop(true);
    current.app.close();
  }
  cleanups.push(stop);
  function request(path: string, params: { method?: string; token?: string; body?: unknown; project?: string; origin?: string } = {}) {
    return fetch('http://127.0.0.1:' + current.server.port + '/api/' + path, {
      method: params.method ?? 'POST',
      headers: {
        [TOKEN_HEADER]: params.token ?? token,
        ...(params.body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(params.project === undefined ? {} : { 'x-lumen-project': params.project }),
        ...(params.origin ? { origin: params.origin } : {}),
      },
      body: JSON.stringify(params.body),
    });
  }
  return {
    request, spec, target, calls, system,
    setup: (upgrading = true, skipped = false) => prepareDesktopNotice(current.app.store, upgrading, skipped,
      existsSync(join(home, 'desktop-linux.json'))),
    restart() { stop(); current = start(); },
  };
}

const present = (path: string) => existsSync(path);

test('desktop endpoints require the local session, a POST and no caller options', async () => {
  const { request, calls, target } = fixture();
  for (const path of ['desktop/status', 'desktop/install']) {
    expect((await request(path, { token: '' })).status).toBe(401);
    expect((await request(path, { origin: 'https://example.org' })).status).toBe(403);
    expect((await request(path, { method: 'GET' })).status).toBe(404);
    expect((await request(path, { method: 'DELETE' })).status).toBe(404);
    expect((await request(path, { project: '..' })).status).toBe(404);
    expect((await request(path + '?port=80')).status).toBe(400);
    for (const body of [{ home: '/tmp' }, { bun: 'other' }, { repo: '/tmp' }, { port: 1 }, { keychainOff: false },
      { action: 'remove' }, { target: '/tmp' }, { auto: true }, []]) {
      expect((await request(path, { body })).status).toBe(400);
    }
  }
  expect((await request('desktop/remove')).status).toBe(404);
  expect(calls).toEqual([]);
  expect(existsSync(target)).toBe(false);
});

test('upgrade offer survives restart once and setup from another project installs the fixed root configuration', async () => {
  const { request, spec, target, restart, setup } = fixture();
  setup();
  restart();
  const project = (await (await request('workspaces', { body: { name: 'Research', project: 'Notes' } })).json() as { id: string }).id;
  const read = () => request('desktop/status', { project }).then(r => r.json());
  const features = async () => (await (await request('meta', { method: 'GET', project })).json() as { features: string[] }).features;
  expect(await features()).toContain('desktop-setup');
  expect(await read()).toEqual({ state: 'missing', offer: true });
  expect(present(target)).toBe(false);
  restart();
  expect(await features()).not.toContain('desktop-setup');
  expect(await (await request('desktop/status')).json()).toEqual({ state: 'missing', offer: false });
  const install = () => request('desktop/install', { project, body: {} }).then(r => r.json());
  expect(await install()).toEqual({ state: 'ready', offer: false });
  const record = join(spec.home, 'desktop-linux.json');
  expect(JSON.parse(readFileSync(record, 'utf8')).spec).toEqual(spec);
  expect(existsSync(join(spec.home, 'projects', project, 'desktop-linux.json'))).toBe(false);
  const text = readFileSync(target, 'utf8');
  expect(text).toContain('LUMEN_HOME=' + spec.home);
  expect(text).toContain('LUMEN_KEYCHAIN=off');
  expect(text).toContain('"--port" "4856"');
  expect(await install()).toEqual({ state: 'ready', offer: false });
  rmSync(target);
  setup();
  expect(await read()).toEqual({ state: 'repair', offer: false });
  expect(await install()).toEqual({ state: 'ready', offer: false });
  expect(readFileSync(target, 'utf8')).toBe(text);
  writeFileSync(target, 'custom launcher');
  expect(await read()).toEqual({ state: 'conflict', offer: false });
  const error = await request('desktop/install');
  expect(error.status).toBe(409);
  expect(await error.json()).toEqual({ error: 'desktop_conflict' });
  expect(readFileSync(target, 'utf8')).toBe('custom launcher');
});

test('installer and headless opt-outs suppress the offer without starting setup', async () => {
  const { request, setup, target } = fixture();
  setup(false);
  setup();
  expect(await (await request('desktop/status')).json()).toEqual({ state: 'missing', offer: false });
  setup(true, true);
  expect(await (await request('desktop/status')).json()).toEqual({ state: 'missing', offer: false });
  expect(existsSync(target)).toBe(false);
});

test('an upgrade can offer to restore a lost managed launcher, even after a normal installer setup', async () => {
  const { request, setup, target } = fixture();
  setup(false);
  await request('desktop/install');
  setup();
  expect(await (await request('desktop/status')).json()).toEqual({ state: 'ready', offer: false });
  rmSync(target);
  setup();
  expect(await (await request('desktop/status')).json()).toEqual({ state: 'repair', offer: true });
  expect(await (await request('desktop/status')).json()).toEqual({ state: 'repair', offer: false });
});

test('a working shortcut with another default app stays usable without claiming link support', async () => {
  const { request, setup, system, target } = fixture();
  system.run = () => 'another.desktop';
  expect(await (await request('desktop/install')).json()).toEqual({ state: 'approval', offer: false });
  setup();
  expect(await (await request('desktop/status')).json()).toEqual({ state: 'approval', offer: false });
  expect(readFileSync(target, 'utf8')).not.toContain('MimeType');
});

test('disabled sessions refuse writes and native errors stay private', async () => {
  const disabled = fixture(() => 'disabled');
  disabled.setup();
  expect(await (await disabled.request('desktop/status')).json()).toEqual({ state: 'disabled', offer: false });
  expect((await disabled.request('desktop/install')).status).toBe(409);
  expect(existsSync(disabled.target)).toBe(false);
  const failed = fixture(() => { throw new Error('private native error'); });
  const response = await failed.request('desktop/install');
  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({ error: 'desktop_failed' });
});

test('concurrent tabs cannot start overlapping installers', async () => {
  const started = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<'ready'>();
  const { request, calls } = fixture(() => { started.resolve(); return finish.promise; });
  const first = request('desktop/install');
  await started.promise;
  try {
    const next = await request('desktop/install');
    expect(next.status).toBe(409);
    expect(await next.json()).toEqual({ error: 'desktop_busy' });
    expect(calls).toEqual(['install']);
  } finally { finish.resolve('ready'); }
  expect((await first).status).toBe(200);
});
