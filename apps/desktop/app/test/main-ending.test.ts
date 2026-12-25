import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { app, BaseWindow, seen } from './fake-electron.ts';
import { startMain } from './main-help.ts';
import { temporary } from './this-mac-help.ts';

test('the Dock opens no window while the app is ending', async (t) => {
  // The app has Lumen if its program is there. It holds the end back.
  const folder = temporary(t);
  mkdirSync(join(folder, 'lumen'));
  writeFileSync(join(folder, 'lumen', 'lumen'), '');
  const open = () => seen.windows.filter((window) => !window.destroyed);
  let shown = 0;
  let ended = 0;
  /** What happens between the last window and the end. */
  let meanwhile = () => {};
  Object.assign(app, {
    getAppPath: () => join(folder, 'app.asar'),
    // As Electron does it: windows first, then the last event.
    quit() {
      app.emit('before-quit');
      if (open().length > 0) return open().forEach((window) => window.close());
      let held = false;
      app.emit('will-quit', { preventDefault: () => (held = true) });
      // Every listener has heard of the closed window by then.
      if (held) queueMicrotask(() => meanwhile());
      else ended += 1;
    },
  });
  Object.assign(BaseWindow.prototype, { show: () => (shown += 1) });
  await startMain(t);
  const [window] = open();
  assert.ok(window);

  // Something isn't saved, and the person stays: the Dock works as before.
  for (const contents of seen.contents) contents.unsaved = true;
  seen.answer = 0;
  app.quit();
  // The window that asks still comes to the front.
  app.emit('activate');
  assert.equal(shown, 1);
  await sleep(50);
  assert.deepEqual(open(), [window]);
  seen.answer = 1;
  window.close();
  await sleep(50);
  assert.equal(open().length, 0);
  assert.equal(ended, 0);
  app.emit('activate');
  assert.equal(open().length, 1);

  let during = -1;
  meanwhile = () => {
    app.emit('activate');
    app.emit('second-instance', {}, []);
    during = open().length;
  };
  for (const contents of seen.contents) contents.unsaved = false;
  app.quit();
  await sleep(50);
  assert.equal(during, 0);
  assert.equal(open().length, 0);
  assert.equal(ended, 1);
});
