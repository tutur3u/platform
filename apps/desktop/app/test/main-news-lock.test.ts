import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { HOME_FOR_ALL } from '../src/shared/labs.ts';
import { app, seen } from './fake-electron.ts';
import { startWithPages } from './news-help.ts';

test('an update is told of only after somebody unlocks the app', async (t) => {
  let note = '';
  const { places, overHome, notice, stand } = await startWithPages(
    t,
    (folder) => {
      note = join(folder, 'updated.json');
      writeFileSync(join(folder, 'started'), '');
      writeFileSync(
        join(folder, 'app-lock.json'),
        '{"on":true,"after":5,"offered":true}'
      );
    }
  );
  assert.equal(seen.proofs.length, 1);
  await stand();
  assert.deepEqual(places(), []);
  assert.equal(notice(), null);
  // An app that ends here tells it at its next start.
  assert.equal(existsSync(note), false);
  seen.proofs[0]?.(true);
  await sleep(200);
  await stand();
  assert.equal(notice()?.title, `Updated to ${app.getVersion()}`);
  assert.equal(existsSync(note), true);
  assert.equal(places().includes('/home'), HOME_FOR_ALL);
  assert.deepEqual(overHome(), []);
});
