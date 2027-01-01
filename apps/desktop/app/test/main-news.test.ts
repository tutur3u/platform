import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { app, seen } from './fake-electron.ts';
import { BUILD, startWithPages } from './news-help.ts';

test('an update is told of once in the corner, and leads to what is new', async (t) => {
  const { overHome, notice, press, noted, stand } = await startWithPages(
    t,
    (folder) => writeFileSync(join(folder, 'started'), '')
  );
  assert.equal(notice(), null);
  await stand();
  assert.equal(notice()?.title, `Updated to ${app.getVersion()}`);
  // Nothing lies over the page, and nothing counts as read.
  assert.deepEqual(overHome(), []);
  assert.equal(noted(), null);

  // A press too soon after the button came doesn't count.
  await sleep(600);
  press('news');
  await sleep(50);
  assert.equal(notice(), null);
  assert.deepEqual(overHome(), ['/settings/whats-new']);
  assert.equal(noted(), BUILD.at);

  // A new window of the same app has nothing to tell.
  for (const window of seen.windows) window.destroy();
  await sleep(20);
  app.emit('activate');
  await sleep(50);
  await stand();
  assert.equal(notice(), null);
  assert.deepEqual(overHome(), []);
});
