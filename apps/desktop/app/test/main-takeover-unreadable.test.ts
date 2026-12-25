import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { app, seen } from './fake-electron.ts';
import { startMain } from './main-help.ts';
import { aLumen, aNote } from './takeover-help.ts';
import { temporary } from './this-mac-help.ts';

const onAMac = { skip: process.platform !== 'darwin' };

test(
  'the window opens although nobody may read the folder of Lumen',
  onAMac,
  async (t) => {
    const folder = temporary(t);
    aLumen(folder);
    const result = aNote(folder, { made: new Date().toISOString() });
    mkdirSync(join(folder, 'lumen-program/lumen'), { recursive: true });
    writeFileSync(join(folder, 'lumen-program/lumen/lumen'), '');
    Object.assign(app, {
      getAppPath: () => join(folder, 'lumen-program/app.asar'),
    });
    const lumen = join(folder, 'Library/Application Support/Lumen');
    chmodSync(lumen, 0);
    try {
      await startMain(t, {}, 0, folder);
      assert.equal(seen.windows.length, 1);
      app.emit('activate');
      await new Promise((resolve) => setTimeout(resolve, 200));
      assert.equal(seen.windows.length, 1);
      assert.equal(seen.boxes.length, 0);
    } finally {
      chmodSync(lumen, 0o700);
    }
    assert.equal(existsSync(result), false);
  }
);
