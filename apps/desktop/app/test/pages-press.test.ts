import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import test, { type TestContext } from 'node:test';
import { runInNewContext } from 'node:vm';
import { type FakeContents, own, seen, session } from './fake-electron.ts';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});
session.fromPartition = () => own;
const { createPagesView } = await import('../src/main/pages/view.ts');
const { createOwnCalls } = await import('../src/main/pages/own-calls.ts');

const DONE = { ok: true, value: null };
const REFUSED = { ok: false, why: 'failed' };
const START = "import { contextBridge, ipcRenderer } from 'electron';";

const PRESSED = ['home.add', 'home.done', 'home.finish', 'home.reopen'];
/** Calls of Home and of Apps that need a click of the mouse or a key. */
const OTHERS = ['home.open', 'home.again', 'home.note', 'home.customize'];
const APPS = ['apps.move', 'apps.signIn', 'signIn'];
const NAMES = [...PRESSED, ...OTHERS, ...APPS];

/** The real view of Home, and what its preload sends to it. */
async function aHome(t: TestContext, place = '/home') {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const log: unknown[][] = [];
  t.mock.method(console, 'warn', (...words: unknown[]) => log.push(words));
  const opened: string[] = [];
  const view = createPagesView({
    kind: 'apps',
    colour: '#ffffff',
    passing: false,
    bridge: {
      version: '0.6.5',
      engine: () => null,
      isOpen: () => true,
      maySend: () => true,
      mayLetOut: async () => false,
    },
    own: createOwnCalls(
      [
        {
          names: NAMES,
          afterClick: NAMES,
          run: () => ({ ok: true, value: null }),
        },
      ],
      () => true
    ),
    leaves: () => true,
    openLink: (url) => void opened.push(url),
    toOld() {},
    moved() {},
    lost() {},
  });
  const contents = seen.contents.at(-1) as FakeContents;
  await view.show(place);
  const from = { senderFrame: contents.mainFrame };
  const ask = (name: string) =>
    contents.ipc.handlers.get('pages:own')?.(from, name, {
      name: 'A private title',
    });
  const done = () => ask('home.done');
  const click = () => {
    contents.emit('before-mouse-event', {}, { type: 'mouseDown' });
    contents.emit('before-mouse-event', {}, { type: 'mouseUp' });
  };

  const now = { isActive: true };
  const clicks: ((event: object) => void)[] = [];
  const text = readFileSync(
    new URL('../src/preload/pages.cts', import.meta.url),
    'utf8'
  );
  assert.ok(text.startsWith(START));
  runInNewContext(stripTypeScriptTypes(text.slice(START.length)), {
    process: { isMainFrame: true },
    navigator: { userActivation: now },
    Element: class {},
    addEventListener(name: string, run: (event: object) => void) {
      if (name === 'click') clicks.push(run);
    },
    ipcRenderer: {
      on: () => {},
      invoke: () => {},
      send: (channel: string) => contents.ipc.emit(channel, from),
    },
    contextBridge: { executeInMainWorld() {}, exposeInMainWorld() {} },
  });
  /** The event that the page gets. The app sees no mouse and no key. */
  const press = (isTrusted = true) => {
    for (const run of clicks)
      run({ isTrusted, target: null, composedPath: () => [] });
  };
  const wait = (ms: number) => t.mock.timers.tick(ms);
  return {
    ...{ ask, click, contents, done, log, now, opened, press, view, wait },
  };
}

test('a press by VoiceOver ticks a task, the first one and each later one', async (t) => {
  const { done, press, wait } = await aHome(t);
  for (let count = 0; count < 3; count += 1) {
    press();
    assert.deepEqual(await done(), DONE);
    // One press does one thing.
    assert.deepEqual(await done(), REFUSED);
    wait(10);
  }
  press();
  wait(1_001);
  assert.deepEqual(await done(), REFUSED);
});

test('a press opens nothing but the four calls of Home', async (t) => {
  const { ask, click, press, wait } = await aHome(t);
  for (const name of PRESSED) {
    press();
    assert.deepEqual(await ask(name), DONE, name);
  }
  for (const name of OTHERS) {
    press();
    assert.deepEqual(await ask(name), REFUSED, name);
    // It is used up, also for a call that it would have been enough for.
    assert.deepEqual(await ask('home.done'), REFUSED, name);
    click();
    assert.deepEqual(await ask(name), DONE, name);
    wait(1_001);
  }
});

test('a press moves no app and starts no sign-in', async (t) => {
  const { ask, click, press, wait } = await aHome(t, '/apps');
  for (const name of APPS) {
    press();
    assert.deepEqual(await ask(name), REFUSED, name);
    click();
    assert.deepEqual(await ask(name), DONE, name);
    wait(1_001);
  }
});

test('a press on a label after a real click still opens nothing else', async (t) => {
  const { ask, click, contents, now, opened, press, wait } = await aHome(t);
  const open = contents.newWindow as (to: { url: string }) => unknown;
  const url = 'https://a.example/';
  click();
  assert.deepEqual(await ask('home.open'), DONE);
  // The browser still takes the person for active, for about five seconds.
  assert.equal(now.isActive, true);
  for (const name of OTHERS) {
    wait(1_001);
    press();
    assert.deepEqual(await ask(name), REFUSED, name);
  }
  press();
  open({ url });
  assert.deepEqual(opened, []);
  click();
  open({ url });
  assert.deepEqual(opened, [url]);
});

test('a page that acts alone is refused, and the log says why', async (t) => {
  const { contents, done, log, now, press } = await aHome(t);
  assert.deepEqual(await done(), REFUSED);
  press(false);
  assert.deepEqual(await done(), REFUSED);
  // As after `click()` on a label: the browser knows of no person.
  now.isActive = false;
  press();
  assert.deepEqual(await done(), REFUSED);
  contents.ipc.emit('pages:press', { senderFrame: null });
  contents.ipc.emit('pages:press', {
    senderFrame: { url: contents.mainFrame.url },
  });
  assert.deepEqual(await done(), REFUSED);
  assert.equal(log.length, 4);
  for (const words of log)
    assert.deepEqual(words, ['[pages] Refused without a click:', 'home.done']);
});

test('a click of the mouse still does one thing and not two', async (t) => {
  const { contents, done, press, wait } = await aHome(t);
  contents.emit('before-mouse-event', {}, { type: 'mouseDown' });
  // Something in the page may act on the way down already.
  assert.deepEqual(await done(), DONE);
  wait(2_000);
  contents.emit('before-mouse-event', {}, { type: 'mouseUp' });
  press();
  assert.deepEqual(await done(), REFUSED);
  contents.emit('before-input-event', {}, { type: 'keyDown', key: ' ' });
  press();
  assert.deepEqual(await done(), DONE);
  press();
  assert.deepEqual(await done(), REFUSED);
});

test('no press counts while Settings lies over the page', async (t) => {
  const { done, press, view } = await aHome(t);
  view.setBehind(true);
  press();
  view.setBehind(false);
  assert.deepEqual(await done(), REFUSED);
});
