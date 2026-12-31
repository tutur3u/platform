import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { app, seen } from './fake-electron.ts';
import { BUILD, startWithPages } from './news-help.ts';

test('what is new opens by itself once after an update', async (t) => {
  const { overHome, noted } = await startWithPages(t, (folder) =>
    writeFileSync(join(folder, 'started'), '')
  );
  assert.deepEqual(overHome(), ['/settings/whats-new']);
  assert.equal(noted(), BUILD.at);

  // A new window of the same app has nothing new.
  for (const window of seen.windows) window.destroy();
  await sleep(20);
  app.emit('activate');
  await sleep(50);
  assert.deepEqual(overHome(), []);
});
