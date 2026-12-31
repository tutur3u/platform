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

test('a download of a model holds it, and so does an engine without an answer', async (t) => {
  const now = {
    status: 200,
    models: 'done',
    speech: 'idle',
  };
  const server = createServer((request, response) => {
    assert.equal(request.headers['x-lumen-token'], 'made-up');
    response.statusCode = now.status;
    response.end(
      JSON.stringify(
        request.url === '/api/voice/local'
          ? { supported: true, models: [], job: { state: now.speech } }
          : { ollama: { state: now.models }, lmstudio: { state: 'idle' } }
      )
    );
  });
  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve())
  );
  const { port } = server.address() as AddressInfo;
  t.after(() => server.close());
  const ask = () =>
    hasEngineWork({ origin: `http://127.0.0.1:${port}`, secret: 'made-up' });
  assert.equal(await ask(), false);
  now.models = 'working';
  assert.equal(await ask(), true);
  now.models = 'failed';
  now.speech = 'working';
  assert.equal(await ask(), true);
  now.speech = 'done';
  now.status = 500;
  assert.equal(await ask(), true);
});
