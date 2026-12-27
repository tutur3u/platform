import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { DATA_NAME } from '../src/main/config.ts';
import { seen, started } from './fake-electron.ts';
import { startMain } from './main-help.ts';

test('a start that macOS explains when asked again opens the planner of the person', async (t) => {
  const { asked } = await startMain(t, {}, undefined, 1);
  assert.equal(started.name, DATA_NAME);
  await sleep(200);
  assert.deepEqual(asked, [
    '/bin/ps',
    '/bin/ps',
    '/bin/ps',
    '/usr/bin/codesign',
  ]);
  const urls = seen.contents.map(({ url }) => url);
  assert.ok(
    urls.some((url) => url.endsWith('this-mac/')),
    urls.join()
  );
  assert.ok(!urls.some((url) => url.endsWith('/message')), urls.join());
});
