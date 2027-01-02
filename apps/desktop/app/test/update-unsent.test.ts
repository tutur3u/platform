import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { pathToFileURL } from 'node:url';
import type { Session } from '../src/main/engine/contract.ts';
import type { UpdateBlock } from '../src/main/private-update/enrollment.ts';
import { firstBlock } from '../src/main/updates/blocks.ts';
import type { UpdateDriver } from '../src/shared/updates.ts';
import { app, autoUpdater, net, seen } from './fake-electron.ts';
import { temporary } from './this-mac-help.ts';
import { openWindow, sidebar, tick } from './window-help.ts';

const { beginAnswer, nativeSession } =
  await import('../src/main/engine/answers.ts');
const { hasUnsent, unsentTexts } = await import('../src/main/chat/account.ts');
const { guardUnsent } = await import('../src/main/chat/unsent-question.ts');
const { BUNDLE_ID, UPDATE_RELEASES_URL } =
  await import('../src/main/config.ts');
const { setLocked } = await import('../src/main/lock/state.ts');
const { startPublic } = await import('../src/main/updates/start.ts');
const { stays } = await import('../src/main/updates/stays.ts');

const PROJECT = '11111111-1111-4111-8111-111111111111';
const STAYS = 0;
const LEAVES = 1;
const kept = unsentTexts({ changed() {} });
async function type(text: string) {
  const { whose } = await kept.read(PROJECT, null);
  await kept.keep(whose, PROJECT, null, text);
}

type Opened = Awaited<ReturnType<typeof openWindow>>['app'];
/** A Mac on which a new version is ready, and text in Chat isn't sent. */
async function ready(t: TestContext) {
  setLocked(false);
  const state = {
    window: null as Opened | null,
    engine: null as Session | null,
  };
  sidebar.mayClose = guardUnsent(
    () => state.window,
    () => {},
    () => null
  );
  const { app: opened } = await openWindow(t, null, undefined, null);
  // Until it is clear that nobody is signed in.
  await new Promise((resolve) => setTimeout(resolve, 900));
  await type('Not sent');
  assert.equal(hasUnsent(), true);

  t.mock.timers.enable({ apis: ['setInterval'] });
  const folder = temporary(t);
  // What macOS leaves there once it has found the new version to be ours.
  const cache = join(folder, 'Library/Caches', `${BUNDLE_ID}.ShipIt`);
  const bundle = join(cache, 'update.1', 'Tuturuuu.app');
  mkdirSync(bundle, { recursive: true });
  const { href } = pathToFileURL(bundle);
  const noted = JSON.stringify({ updateBundleURL: href });
  writeFileSync(join(cache, 'ShipItState.plist'), noted);
  t.mock.method(childProcess, 'spawnSync', () => ({
    status: 1,
    stderr: 'No such xattr',
  }));
  syncBuiltinESMExports();
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  assert.ok(platform);
  Object.defineProperty(process, 'platform', { ...platform, value: 'darwin' });
  const was = { isPackaged: app.isPackaged, getPath: app.getPath };
  Object.assign(app, { isPackaged: true, getPath: () => folder });
  t.after(async () => {
    Object.defineProperty(process, 'platform', platform);
    Object.assign(app, was);
    autoUpdater.removeAllListeners();
    t.mock.restoreAll();
    syncBuiltinESMExports();
    sidebar.mayClose = undefined;
    state.window = null;
    setLocked(false);
    await type('');
  });
  t.mock.method(net, 'fetch', async () => ({ ok: false }));
  t.mock.method(console, 'warn', () => {});
  /** Whether a quit for the update was held back each time. */
  const installs: boolean[] = [];
  t.mock.method(autoUpdater, 'quitAndInstall', () => {
    let isHeld = false;
    app.emit('before-quit', {
      preventDefault: () => {
        isHeld = true;
      },
    });
    installs.push(isHeld);
  });
  const others = { chooser: false, computer: false, engine: false };
  state.window = opened;
  const drivers: UpdateDriver[] = [];
  startPublic(
    {
      window: () => state.window,
      blocked: () => firstBlock({ ...others, draft: hasUnsent() }),
      engine: () => state.engine,
    },
    {
      attach(driver) {
        drivers.push(driver);
        return () => {};
      },
    },
    'stable',
    `${UPDATE_RELEASES_URL}latest/releases.json`
  );
  await tick();
  autoUpdater.emit('update-downloaded');
  const [driver] = drivers;
  assert.ok(driver);
  assert.equal(driver.read()?.is, 'ready');
  driver.prefer({ auto: true, when: 'idle' });
  seen.boxes.length = 0;
  seen.button = STAYS;
  /** The person presses the button of the update. */
  const press = async () => {
    const isTaken = await driver.install();
    for (let turn = 0; turn < 5; turn++) await tick();
    return isTaken;
  };
  const wait = async () => {
    t.mock.timers.tick(60_000);
    for (let turn = 0; turn < 5; turn++) await tick();
  };
  return { opened, state, others, installs, press, wait };
}

test('the button of an update asks about unsent text, and a yes installs it once', async (t) => {
  const { opened, installs, press } = await ready(t);
  assert.equal(await press(), true);
  assert.equal(seen.boxes.length, 1);
  assert.equal(opened.window.isDestroyed(), false);
  assert.deepEqual(installs, []);
  assert.equal((await kept.read(PROJECT, null)).text, 'Not sent');

  seen.button = LEAVES;
  assert.equal(await press(), true);
  assert.equal(seen.boxes.length, 2);
  assert.equal(opened.window.isDestroyed(), true);
  // One install, and the yes is not asked for again.
  assert.deepEqual(installs, [false]);
});

test('whatever else holds it back still does, also behind unsent text', async (t) => {
  const { opened, others, installs, press } = await ready(t);
  seen.button = LEAVES;
  for (const what of ['chooser', 'computer', 'engine'] as const) {
    others[what] = true;
    assert.equal(await press(), false, what);
    others[what] = false;
  }
  setLocked(true);
  assert.equal(await press(), false);
  setLocked(false);
  assert.deepEqual(seen.boxes, []);
  assert.deepEqual(installs, []);
  assert.equal(opened.window.isDestroyed(), false);
});

test('without a window, or by the clock, it waits and asks nobody', async (t) => {
  const { opened, state, installs, press, wait } = await ready(t);
  seen.button = LEAVES;
  seen.idle = 3_600;
  t.after(() => {
    seen.idle = 0;
  });
  await wait();
  state.window = null;
  assert.equal(await press(), false);
  await wait();
  assert.deepEqual(seen.boxes, []);
  assert.deepEqual(installs, []);
  assert.equal(opened.window.isDestroyed(), false);
});

test('without a window, an answer that only the engine knows of holds it back', async (t) => {
  const { opened, state, others, installs, press } = await ready(t);
  await type('');
  opened.window.destroy();
  state.window = null;
  const engine = { origin: 'http://127.0.0.1:1', secret: 'made-up' };
  state.engine = engine as Session;
  nativeSession(engine);
  const now = { held: [] as object[], asked: 0, during() {} };
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    assert.equal(url, `${engine.origin}/api/held`);
    now.asked += 1;
    now.during();
    return Response.json(now.held);
  });
  // The connection broke off, and the engine goes on with the answer.
  beginAnswer(engine)?.failed(false);
  now.held = [{ why: 'answering' }];
  assert.equal(await press(), false);
  assert.equal(stays.last, 'writing');
  now.held = [{}];
  assert.equal(await press(), false);
  assert.equal(stays.last, 'silent');

  // Something else begins while the engine is asked.
  now.held = [];
  now.during = () => {
    others.computer = true;
  };
  assert.equal(await press(), false);
  assert.equal(stays.last, 'computer');
  others.computer = false;
  now.during = () => {
    state.engine = { ...engine } as Session;
  };
  assert.equal(await press(), false);
  assert.equal(stays.last, 'starting');
  state.engine = engine as Session;
  now.during = () => {};
  assert.deepEqual(installs, []);

  assert.equal(await press(), true);
  assert.equal(now.asked, 5);
  assert.deepEqual(installs, [false]);
});

test('unsent text is named only when nothing else holds an update back', () => {
  const none = { chooser: false, computer: false, engine: false, draft: false };
  assert.equal(firstBlock(none), false);
  assert.equal(firstBlock({ ...none, draft: true }), 'draft');
  for (const what of ['chooser', 'computer', 'engine'] satisfies UpdateBlock[])
    assert.equal(firstBlock({ ...none, draft: true, [what]: true }), what);
});

test('an update by the clock waits for unsent text and asks nobody', async (t) => {
  const { opened } = await ready(t);
  seen.idle = 3_600;
  seen.button = LEAVES;
  t.after(() => {
    seen.idle = 0;
  });
  assert.ok(opened.quitForUpdate);
  // Also if the update itself didn't look at the text.
  await opened.quitForUpdate(() => true);
  assert.deepEqual(seen.boxes, []);
  assert.equal(opened.window.isDestroyed(), false);
  // Once it is sent, the same update goes on.
  await type('');
  await opened.quitForUpdate(() => true);
  assert.deepEqual(seen.boxes, []);
  assert.equal(opened.window.isDestroyed(), true);
});

test('a normal quit asks about unsent text each time', async (t) => {
  const { opened } = await ready(t);
  const quit = async () => {
    app.emit('before-quit', { preventDefault() {} });
    opened.window.close();
    for (let turn = 0; turn < 5; turn++) await tick();
  };
  seen.button = STAYS;
  await quit();
  assert.equal(seen.boxes.length, 1);
  assert.equal(opened.window.isDestroyed(), false);
  assert.equal((await kept.read(PROJECT, null)).text, 'Not sent');
  seen.button = LEAVES;
  await quit();
  assert.equal(seen.boxes.length, 2);
  assert.equal(opened.window.isDestroyed(), true);
});
