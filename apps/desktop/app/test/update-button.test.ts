import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { registerHooks, syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { pathToFileURL } from 'node:url';
import type { AppWindow } from '../src/main/app-window.ts';
import type { UpdateDriver } from '../src/shared/updates.ts';
import { app, autoUpdater, BaseWindow, dialog, net } from './fake-electron.ts';
import { temporary } from './this-mac-help.ts';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});
const { BUNDLE_ID, UPDATE_RELEASES_URL } =
  await import('../src/main/config.ts');
const { hasQuestion, whileOpen } = await import('../src/main/lock/state.ts');
const { startPublic } = await import('../src/main/updates/start.ts');
const turn = () => new Promise((resolve) => setImmediate(resolve));

/** A public app that runs, and a version that came out long ago. */
async function start(t: TestContext) {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const folder = temporary(t);
  // What macOS leaves there once it has found the new version to be ours.
  const cache = join(folder, 'Library/Caches', `${BUNDLE_ID}.ShipIt`);
  const bundle = join(cache, 'update.1', 'Tuturuuu.app');
  mkdirSync(bundle, { recursive: true });
  const noted = { updateBundleURL: pathToFileURL(bundle).href };
  writeFileSync(join(cache, 'ShipItState.plist'), JSON.stringify(noted));
  t.mock.method(childProcess, 'spawnSync', () => ({
    status: 1,
    stderr: 'No such xattr',
  }));
  syncBuiltinESMExports();
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  assert.ok(platform);
  const was = { isPackaged: app.isPackaged, getPath: app.getPath };
  Object.defineProperty(process, 'platform', { ...platform, value: 'darwin' });
  Object.assign(app, { isPackaged: true, getPath: () => folder });
  t.after(() => {
    Object.defineProperty(process, 'platform', platform);
    Object.assign(app, was);
    autoUpdater.removeAllListeners();
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  t.mock.method(console, 'warn', () => {});
  t.mock.method(autoUpdater, 'setFeedURL', () => {});
  t.mock.method(autoUpdater, 'checkForUpdates', () => {});
  const version = '999.0.0';
  const updateTo = { version, pub_date: '2001-01-01T00:00:00.000Z' };
  const file = { currentRelease: version, releases: [{ version, updateTo }] };
  t.mock.method(net, 'fetch', async () => ({
    ok: true,
    text: async () => JSON.stringify(file),
  }));
  const boxes: AbortSignal[] = [];
  // As macOS: it stays until somebody answers, or the app takes it away.
  t.mock.method(
    dialog,
    'showMessageBox',
    (_window: unknown, { signal }: { signal: AbortSignal }) => {
      boxes.push(signal);
      return new Promise((resolve) =>
        signal.addEventListener('abort', () =>
          resolve({ response: 1, checkboxChecked: false })
        )
      );
    }
  );
  const told = { closed: 0 };
  const window = {
    window: new BaseWindow({}),
    closeForUpdate() {
      if (hasQuestion()) return false;
      told.closed += 1;
      return true;
    },
  } as unknown as AppWindow;
  const drivers: UpdateDriver[] = [];
  startPublic(
    { window: () => window, blocked: () => false, engine: () => null },
    {
      attach(driver) {
        drivers.push(driver);
        return () => {};
      },
    },
    'stable',
    `${UPDATE_RELEASES_URL}latest/releases.json`
  );
  await turn();
  const [driver] = drivers;
  assert.ok(driver);
  return { driver, boxes, told };
}

test('an old version that macOS is loading is no reason for the download page', async (t) => {
  const { driver, boxes } = await start(t);
  autoUpdater.emit('checking-for-update');
  autoUpdater.emit('update-available');
  await turn();
  assert.equal(driver.read().is, 'loading');
  assert.equal(boxes.length, 0);
});

test('the offer of the download page never holds "Restart to update" back', async (t) => {
  const { driver, boxes, told } = await start(t);
  // Twice in a row, such as a server that gives nothing.
  autoUpdater.emit('error', new Error('no file'));
  driver.check();
  await turn();
  autoUpdater.emit('error', new Error('no file'));
  await turn();
  assert.equal(boxes.length, 1);
  assert.equal(hasQuestion(), true);

  driver.check();
  await turn();
  autoUpdater.emit('update-downloaded');
  await turn();
  assert.equal(driver.read().is, 'ready');
  assert.equal(boxes[0]?.aborted, true);
  assert.equal(hasQuestion(), false);
  assert.equal(await driver.install(), true);
  assert.equal(told.closed, 1);
});

test('another question still holds the restart back', async (t) => {
  const { driver, told } = await start(t);
  autoUpdater.emit('update-downloaded');
  let answer = (_yes: boolean) => {};
  const asked = whileOpen(
    () => new Promise<boolean>((resolve) => (answer = resolve)),
    false
  );
  assert.equal(await driver.install(), false);
  answer(true);
  await asked;
  assert.equal(await driver.install(), true);
  assert.equal(told.closed, 1);
});
