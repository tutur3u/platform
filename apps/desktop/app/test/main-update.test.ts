import assert from 'node:assert/strict';
import test, { type Mock } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { MenuItemConstructorOptions } from 'electron';
import { UPDATE_INTERVAL_MS } from '../src/main/config.ts';
import { app, autoUpdater, Menu, net, seen } from './fake-electron.ts';
import { startMain } from './main-help.ts';

test('an update is looked for, offered, and installed on the way out', async (t) => {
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
    getVersion: () => '0.1.0',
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
      app.emit('will-quit', event);
      if (!event.defaultPrevented) ended += 1;
    },
  });
  Object.assign(autoUpdater, {
    checkForUpdates: () => void (looks += 1),
    quitAndInstall() {
      assert.equal(open().length, 0);
      installs += 1;
      setImmediate(() => app.quit());
    },
  });
  await startMain(t);

  const { calls } = (setInterval as unknown as Mock<typeof setInterval>).mock;
  const hourly = calls.find((call) => call.arguments[1] === UPDATE_INTERVAL_MS);
  const look = async (version: string) => {
    const updateTo = { version, pub_date: new Date().toISOString() };
    list = JSON.stringify({
      currentRelease: version,
      releases: [{ version, updateTo }],
    });
    (hourly?.arguments[0] as () => void)();
    await sleep(5);
  };
  for (const version of ['0.0.8', '0.1.0', '']) await look(version);
  assert.equal(looks, 0);
  await look('0.1.1');
  assert.equal(looks, 1);

  const restart = () => {
    const items = menu[0]?.submenu as MenuItemConstructorOptions[] | undefined;
    return items?.find(({ label }) => label === 'Restart to Update')?.click as
      | (() => void)
      | undefined;
  };
  assert.equal(restart(), undefined);
  autoUpdater.emit('update-downloaded');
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
  assert.equal(open().length, 1);

  // Something isn't saved, and the person stays.
  for (const contents of seen.contents) contents.unsaved = true;
  seen.answer = 0;
  restart()?.();
  await sleep(50);
  assert.equal(seen.questions, 1);
  assert.equal(open().length, 1);
  assert.equal(installs, 0);

  seen.answer = 1;
  restart()?.();
  await sleep(50);
  assert.equal(open().length, 0);
  assert.equal(installs, 1);
  assert.equal(ended, 1);
});
