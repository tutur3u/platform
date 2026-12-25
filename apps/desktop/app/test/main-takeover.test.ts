import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { app, seen } from './fake-electron.ts';
import { until } from './lumen-help.ts';
import { startMain } from './main-help.ts';
import { aLumen, pictureOf } from './takeover-help.ts';
import { temporary } from './this-mac-help.ts';

const onAMac = { skip: process.platform !== 'darwin' };

test(
  'the first start offers the data of Lumen, and copies nothing',
  onAMac,
  async (t) => {
    const folder = temporary(t);
    const lumen = aLumen(folder);
    const before = pictureOf(lumen);
    mkdirSync(join(folder, 'lumen-program/lumen'), { recursive: true });
    writeFileSync(join(folder, 'lumen-program/lumen/lumen'), '');
    Object.assign(app, {
      getAppPath: () => join(folder, 'lumen-program/app.asar'),
    });
    // The first button is "Not now".
    seen.button = 0;
    await startMain(t, {}, 0, folder);
    assert.ok(await until(() => existsSync(join(folder, 'lumen-later'))));
    assert.equal(seen.boxes.length, 1);
    assert.match(seen.boxes[0]?.message ?? '', /Copy your data from Lumen/);
    assert.equal(existsSync(join(folder, 'Lumen')), false);
    assert.deepEqual(pictureOf(lumen), before);

    // Coming back to the app is no reason to ask again.
    app.emit('activate');
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(seen.boxes.length, 1);
  }
);
