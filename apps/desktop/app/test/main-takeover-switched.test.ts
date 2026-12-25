import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { app, own, seen, session } from './fake-electron.ts';
import { until } from './lumen-help.ts';
import { startMain } from './main-help.ts';
import { aLumen, aNote, pictureOf } from './takeover-help.ts';
import { temporary } from './this-mac-help.ts';

const onAMac = { skip: process.platform !== 'darwin' };

test('a start with a switch asks for nothing from Lumen', onAMac, async (t) => {
  const folder = temporary(t);
  const lumen = aLumen(folder);
  const before = pictureOf(lumen);
  const { fromPartition } = session;
  session.fromPartition = (name) =>
    name === 'persist:lumen' ? own : fromPartition(name);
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

  // Nor after a click in Lumen, which skips the first look at the start.
  const result = aNote(folder, { made: new Date().toISOString() });
  app.emit('activate');
  const says = () =>
    seen.contents.some(({ url }) =>
      decodeURIComponent(url).includes('Only samples for now')
    );
  assert.ok(await until(says));
  await sleep(200);
  assert.equal(seen.boxes.length, 0);
  assert.equal(existsSync(join(folder, 'Lumen')), false);
  assert.equal(existsSync(result), false);
  assert.deepEqual(pictureOf(lumen), before);
});
