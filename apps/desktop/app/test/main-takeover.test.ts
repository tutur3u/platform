import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { app, seen } from './fake-electron.ts';
import { until } from './lumen-help.ts';
import { startMain } from './main-help.ts';
import { aLumen, aNote, pictureOf } from './takeover-help.ts';
import { temporary } from './this-mac-help.ts';

const onAMac = { skip: process.platform !== 'darwin' };

test(
  'nobody is asked about the data of Lumen, and a click there is answered',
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
    // The second button would copy.
    seen.button = 1;
    await startMain(t, {}, 0, folder);
    const result = aNote(folder, { made: new Date().toISOString() });
    app.emit('activate');
    assert.ok(await until(() => existsSync(result)));
    const { state } = JSON.parse(readFileSync(result, 'utf8'));
    assert.equal(state, 'failed');
    assert.equal(seen.boxes.length, 0);
    for (const name of ['lumen-later', 'Lumen'])
      assert.equal(existsSync(join(folder, name)), false, name);
    assert.deepEqual(pictureOf(lumen), before);
  }
);
