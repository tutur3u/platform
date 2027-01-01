import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { HOME_FOR_ALL } from '../src/shared/labs.ts';
import { seen } from './fake-electron.ts';
import { BUILD, startWithPages } from './news-help.ts';

test('what is new waits until somebody unlocks the app', async (t) => {
  const { places, overHome, noted } = await startWithPages(t, (folder) => {
    writeFileSync(join(folder, 'started'), '');
    writeFileSync(
      join(folder, 'app-lock.json'),
      '{"on":true,"after":5,"offered":true}'
    );
  });
  assert.equal(seen.proofs.length, 1);
  assert.deepEqual(places(), []);
  assert.equal(noted(), null);
  seen.proofs[0]?.(true);
  await sleep(200);
  assert.deepEqual(overHome(), ['/settings/whats-new']);
  assert.equal(places().includes('/home'), HOME_FOR_ALL);
  assert.equal(noted(), BUILD.at);
});
