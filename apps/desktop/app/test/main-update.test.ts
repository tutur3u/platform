import assert from 'node:assert/strict';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { type Mock } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import type { MenuItemConstructorOptions } from 'electron';
import { BUNDLE_ID, UPDATE_INTERVAL_MS } from '../src/main/config.ts';
import { app, autoUpdater, Menu, net, seen } from './fake-electron.ts';
import { startMain } from './main-help.ts';
import { temporary } from './this-mac-help.ts';

/** A busy Mac is slow, but a way out that waits for its time limit is a fault. */
async function until(isDone: () => boolean): Promise<void> {
  for (let tries = 0; !isDone() && tries < 150; tries += 1) await sleep(20);
}

test('an update is looked for, offered, and installed on the way out', async (t) => {
  // The app has Lumen if its program is there. Nobody opens it here.
  const folder = temporary(t);
  mkdirSync(join(folder, 'lumen'));
  writeFileSync(join(folder, 'lumen', 'lumen'), '');
  let lastEvents = 0;
  let list = '';
  let looks = 0;
  let installs = 0;
  let ended = 0;
  let menu: MenuItemConstructorOptions[] = [];
  const open = () => seen.windows.filter((window) => !window.destroyed);
  Object.assign(net, {
    fetch: async () => ({ ok: true, text: async () => list }),
  });
  Object.assign(Menu, {
    buildFromTemplate(template: MenuItemConstructorOptions[]) {
      menu = template;
      return {};
    },
  });
  Object.assign(app, {
    getVersion: () => '1.0.0',
    getAppPath: () => join(folder, 'app.asar'),
    // As Electron does it: windows first, then the last event.
    quit() {
      app.emit('before-quit');
      if (open().length > 0) return open().forEach((window) => window.close());
      const event = {
        defaultPrevented: false,
        preventDefault() {
          event.defaultPrevented = true;
        },
      };
      lastEvents += 1;
      app.emit('will-quit', event);
      if (!event.defaultPrevented) ended += 1;
    },
  });
  Object.assign(autoUpdater, {
    checkForUpdates: () => void (looks += 1),
    quitAndInstall() {
      assert.equal(open().length, 0);
      // Lumen holds the first one back until it has closed.
      assert.equal(lastEvents, 2);
      installs += 1;
      setImmediate(() => app.quit());
    },
  });
  const { asked } = await startMain(t);

  const { calls } = (setInterval as unknown as Mock<typeof setInterval>).mock;
  const hourly = calls.find((call) => call.arguments[1] === UPDATE_INTERVAL_MS);
  const look = async (version: string) => {
    const updateTo = { version, pub_date: new Date().toISOString() };
    list = JSON.stringify({
      currentRelease: version,
      releases: [{ version, updateTo }],
    });
    const tick = hourly?.arguments[0] as (() => void) | undefined;
    tick?.();
    await sleep(5);
  };
  for (const version of ['0.9.8', '1.0.0', '']) await look(version);
  assert.equal(looks, 0);
  await look('1.0.1');
  await until(() => looks > 0);
  assert.equal(looks, 1);

  const restart = () => {
    const items = menu[0]?.submenu as MenuItemConstructorOptions[] | undefined;
    return items?.find(({ label }) => label === 'Restart to Update')?.click as
      | (() => void)
      | undefined;
  };
  assert.equal(restart(), undefined);
  const place = join(folder, 'Library/Caches', `${BUNDLE_ID}.ShipIt`);
  const fresh = join(place, 'update.abc/Tuturuuu.app');
  mkdirSync(fresh, { recursive: true });
  const updateBundleURL = pathToFileURL(fresh).href;
  writeFileSync(
    join(place, 'ShipItState.plist'),
    JSON.stringify({ updateBundleURL })
  );
  const { getPath } = app as unknown as { getPath(name: string): string };
  Object.assign(app, {
    getPath: (name: string) => (name === 'home' ? folder : getPath(name)),
  });
  autoUpdater.emit('update-downloaded');
  // It is looked at before anything is offered.
  assert.equal(
    asked.at(-1),
    `/usr/bin/xattr -p com.apple.quarantine ${realpathSync(fresh)}`
  );
  assert.ok(restart());
  assert.equal(seen.boxes.length, 0);

  seen.button = 1;
  app.emit('did-become-active');
  app.emit('did-become-active');
  // A fault now leads nobody to the download page.
  autoUpdater.emit('error', new Error('late'));
  await sleep(5);
  assert.deepEqual(
    seen.boxes.map(({ message }) => message),
    ['An update is ready']
  );
  // Return must not restart the app of somebody who is typing.
  assert.equal((seen.boxes[0] as { defaultId?: number }).defaultId, 1);
  assert.equal(open().length, 1);

  // Something isn't saved, and the person stays.
  for (const contents of seen.contents) contents.unsaved = true;
  seen.answer = 0;
  restart()?.();
  await until(() => seen.questions > 0);
  await sleep(50);
  assert.equal(seen.questions, 1);
  assert.equal(open().length, 1);
  assert.equal(installs, 0);

  seen.answer = 1;
  restart()?.();
  await until(() => ended > 0);
  assert.equal(open().length, 0);
  assert.equal(installs, 1);
  assert.equal(ended, 1);
});
