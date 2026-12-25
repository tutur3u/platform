import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { app, seen } from './fake-electron.ts';
import { startMain } from './main-help.ts';
import { aLumen, pictureOf } from './takeover-help.ts';
import { temporary } from './this-mac-help.ts';

const onAMac = { skip: process.platform !== 'darwin' };

test('a start with a switch asks for nothing from Lumen', onAMac, async (t) => {
  const folder = temporary(t);
  const lumen = aLumen(folder);
  const before = pictureOf(lumen);
  mkdirSync(join(folder, 'lumen-program/lumen'), { recursive: true });
  writeFileSync(join(folder, 'lumen-program/lumen/lumen'), '');
  Object.assign(app, {
    getAppPath: () => join(folder, 'lumen-program/app.asar'),
  });
  // The second button would copy.
  seen.button = 1;
  process.argv.push('--remote-debugging-port=0');
  await startMain(t, {}, 0, folder);
  await sleep(500);
  assert.equal(seen.boxes.length, 0);
  for (const name of ['lumen-later', 'Lumen'])
    assert.equal(existsSync(join(folder, name)), false, name);
  assert.deepEqual(pictureOf(lumen), before);
});
