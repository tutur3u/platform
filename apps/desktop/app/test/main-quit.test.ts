import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { app } from './fake-electron.ts';
import { startMain } from './main-help.ts';
import { temporary } from './this-mac-help.ts';

test('with Lumen closed, the app quits the first time it is asked to', async (t) => {
  // The app has Lumen if its program is there. Nobody opens it here.
  const folder = temporary(t);
  mkdirSync(join(folder, 'lumen'));
  writeFileSync(join(folder, 'lumen', 'lumen'), '');
  let quits = 0;
  let isCallingOff = false;
  Object.assign(app, {
    getAppPath: () => join(folder, 'app.asar'),
    // Electron ignores a quit until it has called the last one off.
    quit() {
      if (!isCallingOff) quits += 1;
    },
  });
  await startMain(t);

  let held = 0;
  const event = { preventDefault: () => (held += 1) };
  isCallingOff = true;
  app.emit('will-quit', event);
  // Every promise that is ready runs before Electron goes on.
  setImmediate(() => {
    isCallingOff = false;
  });
  await sleep(50);
  assert.equal(held, 1);
  assert.equal(quits, 1);

  app.emit('will-quit', event);
  assert.equal(held, 1);
});
