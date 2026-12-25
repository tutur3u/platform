import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { seen } from './fake-electron.ts';
import { startMain } from './main-help.ts';
import { snapshot } from './this-mac-help.ts';

test('the app started with a variable that gives orders keeps the planner closed', async (t) => {
  const { mac, before, asked } = await startMain(t, {
    NODE_COMPILE_CACHE: '/made-up',
  });
  await sleep(200);
  const message = seen.contents.find(({ url }) => url.endsWith('/message'));
  assert.ok(message, seen.contents.map(({ url }) => url).join());
  // Not even a duplicate was made to look into. macOS was asked only how the
  // app was started, which chooses its folder, and not for the planner.
  assert.deepEqual(Object.keys(snapshot(mac.root)), before);
  assert.deepEqual(asked, ['/bin/ps']);
});
