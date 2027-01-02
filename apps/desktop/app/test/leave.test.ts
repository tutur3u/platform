import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import { app, notices } from './fake-electron.ts';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});
const { createLeave } = await import('../src/main/updates/leave.ts');
const { hearOpened, sayOpened } = await import('../src/main/updates/opened.ts');
const { hasEngineWork } = await import('../src/main/updates/engine-work.ts');
const { CHANNEL } = await import('../src/shared/news/entries.ts');

function leaving(t: test.TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const on = {
    isFree: async () => true,
    isUntouched: true,
    /** What the window says to a quit. */
    closes: true,
    quits: 0,
    listeners: [] as { to: string; run: () => void }[],
    pass: async (ms: number) => {
      t.mock.timers.tick(ms);
      await turn();
    },
    opens: async () => {
      for (const { run } of [...on.listeners]) run();
      await turn();
    },
  };
  const leave = createLeave({
    hear(to, run) {
      const one = { to, run };
      on.listeners.push(one);
      return () => void on.listeners.splice(on.listeners.indexOf(one), 1);
    },
    isFree: () => on.isFree(),
    checkpoint: () => () => on.isUntouched,
    quit() {
      on.quits += 1;
      return on.closes;
    },
  });
  return { on, leave };
}

test('it quits only once the other window is there', async (t) => {
  const { on, leave } = leaving(t);
  leave.expect('nightly');
  assert.deepEqual(
    on.listeners.map(({ to }) => to),
    ['nightly']
  );
  await on.pass(5 * 60_000);
  assert.equal(on.quits, 0);
  await on.opens();
  assert.equal(on.quits, 1);
  assert.equal(on.listeners.length, 0);
  await on.pass(60_000);
  assert.equal(on.quits, 1);
});

test('it stays if the other app never says that it is open', async (t) => {
  const { on, leave } = leaving(t);
  leave.expect('stable');
  await on.pass(10 * 60_000);
  assert.equal(on.listeners.length, 0);
  assert.equal(on.quits, 0);
});

test('it stays if the start was called off', async (t) => {
  const { on, leave } = leaving(t);
  leave.expect('stable')();
  assert.equal(on.listeners.length, 0);
  await on.pass(10 * 60_000);
  assert.equal(on.quits, 0);
});

test('it waits for what is under way, also when nobody can say', async (t) => {
  const { on, leave } = leaving(t);
  on.isFree = async () => false;
  leave.expect('nightly');
  await on.opens();
  for (let at = 0; at < 200; at += 1) await on.pass(5_000);
  assert.equal(on.quits, 0);
  on.isFree = () => Promise.reject(new Error('No answer'));
  await on.pass(5_000);
  assert.equal(on.quits, 0);
  on.isFree = async () => true;
  // The window is asking something of its own.
  on.closes = false;
  await on.pass(5_000);
  assert.equal(on.quits, 1);
  on.closes = true;
  await on.pass(5_000);
  await on.pass(5_000);
  assert.equal(on.quits, 2);
});

test('it stays for whoever comes back to it', async (t) => {
  const { on, leave } = leaving(t);
  on.isFree = async () => false;
  leave.expect('nightly');
  await on.opens();
  on.isUntouched = false;
  on.isFree = async () => true;
  await on.pass(5_000);
  on.isUntouched = true;
  await on.pass(60_000);
  assert.equal(on.quits, 0);
});

test('only the last choice counts', async (t) => {
  const { on, leave } = leaving(t);
  leave.expect('stable');
  leave.expect('canary');
  assert.deepEqual(
    on.listeners.map(({ to }) => to),
    ['canary']
  );
});

test(
  'an app says that its window is there, and again each time it is opened',
  { skip: process.platform !== 'darwin' && 'only macOS has these messages' },
  async (t) => {
    t.mock.timers.enable({ apis: ['setInterval'] });
    t.after(() => app.removeAllListeners('activate'));
    const heard: string[] = [];
    const deafen = hearOpened(CHANNEL, () => heard.push('this'));
    hearOpened('dev', () => heard.push('another'));
    let isSeen = false;
    sayOpened(() => isSeen);
    t.mock.timers.tick(2_000);
    assert.deepEqual(heard, []);
    isSeen = true;
    t.mock.timers.tick(2_000);
    assert.deepEqual(heard, ['this']);
    app.emit('activate');
    assert.deepEqual(heard, ['this', 'this']);
    deafen();
    app.emit('activate');
    assert.equal(heard.length, 2);
    // Nothing about the person or this Mac goes to other programs.
    assert.deepEqual(notices.sent[0]?.[1], { channel: CHANNEL });
  }
);

test('a download or an answer holds it, and so does an engine without an answer', async (t) => {
  const now: { status: number; held: unknown } = { status: 200, held: [] };
  const server = createServer((request, response) => {
    assert.equal(request.headers['x-lumen-token'], 'made-up');
    // As an engine answers whose first project is deleted.
    const isHeld = request.url === '/api/held';
    response.statusCode = isHeld ? now.status : 410;
    response.end(JSON.stringify(isHeld ? now.held : {}));
  });
  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve())
  );
  const { port } = server.address() as AddressInfo;
  t.after(() => server.close());
  const ask = () =>
    hasEngineWork({ origin: `http://127.0.0.1:${port}`, secret: 'made-up' });
  assert.equal(await ask(), false);
  now.held = [{ why: 'download', project: 'another' }];
  assert.equal(await ask(), true);
  now.held = [{ why: 'answering', project: null }];
  assert.equal(await ask(), true);
  now.held = [{ why: 'reading', project: null }];
  assert.equal(await ask(), false);
  for (const odd of [{}, null, [null], [{ project: null }]]) {
    now.held = odd;
    assert.equal(await ask(), true);
  }
  now.held = [];
  for (const status of [410, 500]) {
    now.status = status;
    assert.equal(await ask(), true);
  }
});

/** `leaveFor` with a window of its own, and one thing after the other under way. */
test('everything that a quit would end keeps the app, until it is over', async (t) => {
  if (process.platform !== 'darwin') return t.skip('only macOS says it');
  const { leaveFor } = await import('../src/main/updates/start.ts');
  const { createOwnCalls } = await import('../src/main/pages/own-calls.ts');
  const {
    notices: said,
    seen,
    BaseWindow,
  } = await import('./fake-electron.ts');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const windows = [...seen.windows];
  t.after(() => void seen.windows.splice(0, seen.windows.length, ...windows));
  seen.windows.length = 0;
  const one = new BaseWindow();
  one.focused = false;
  const now = { isDone: true, closed: 0 };
  const window = {
    window: one,
    isDone: async () => now.isDone,
    closeForUpdate() {
      now.closed += 1;
      return true;
    },
  };
  const leave = leaveFor({
    window: () => window as never,
    blocked: () => false,
    engine: () => null,
  });
  const settle = async () => {
    for (let at = 0; at < 6; at += 1) await turn();
  };
  const pass = async () => {
    t.mock.timers.tick(5_000);
    await settle();
  };
  const opens = async () => {
    const other = CHANNEL === 'nightly' ? 'stable' : 'nightly';
    leave.expect(other);
    for (const [name, run] of [...said.heard.values()])
      run(name, { channel: other });
    await settle();
  };
  const holds = async (what: string, over: () => void) => {
    now.closed = 0;
    await opens();
    await pass();
    assert.equal(now.closed, 0, what);
    over();
    await settle();
    await pass();
    assert.equal(now.closed, 1, `${what} is over`);
  };

  // A page says no: a dictation that is written down or has failed, a draft.
  now.isDone = false;
  await holds('a page that is busy', () => {
    now.isDone = true;
  });
  one.focused = true;
  await holds('a window in front', () => {
    one.focused = false;
  });
  // An export or the choice of a version runs on after its question.
  const work = Promise.withResolvers<{ ok: true; value: null }>();
  const calls = createOwnCalls(
    [
      {
        names: ['lumenData.exportAll'],
        asks: ['lumenData.exportAll'],
        run: () => work.promise,
      },
    ],
    () => true
  );
  const exporting = calls('lumenData.exportAll', null, {
    wasClicked: () => true,
    page: { isCurrent: () => true } as never,
  });
  await holds('an export', () => work.resolve({ ok: true, value: null }));
  assert.equal((await exporting).ok, true);
});

test('a new choice ends the wait for the last one', async (t) => {
  const { on, leave } = leaving(t);
  leave.expect('stable');
  leave.forget();
  assert.equal(on.listeners.length, 0);
  await on.pass(10 * 60_000);
  assert.equal(on.quits, 0);
});

test('it no longer looks for a window that never comes', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  t.after(() => app.removeAllListeners('activate'));
  let looks = 0;
  sayOpened(() => {
    looks += 1;
    return false;
  });
  t.mock.timers.tick(11 * 60_000);
  const before = looks;
  t.mock.timers.tick(60_000);
  assert.equal(looks, process.platform === 'darwin' ? before : 0);
});

test('the other app opens also when macOS lets nobody listen', async (t) => {
  if (process.platform !== 'darwin') return t.skip('only macOS says it');
  const { systemPreferences } = await import('./fake-electron.ts');
  t.mock.method(console, 'warn', () => {});
  t.mock.method(systemPreferences, 'subscribeNotification', () => {
    throw new Error('No');
  });
  assert.doesNotThrow(() => hearOpened('nightly', () => {})());
});
