import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { seen, started } from './fake-electron.ts';
import { startMain } from './main-help.ts';
import { snapshot } from './this-mac-help.ts';

test('a start that macOS did not explain in time opens no planner later', async (t) => {
  const { mac, before, asked } = await startMain(t, {}, undefined, 2);
  assert.equal(started.name, 'Tuturuuu Desktop Test');
  // Whoever asks now would hear that this is a plain start.
  await sleep(200);
  assert.deepEqual(asked, ['/bin/ps', '/bin/ps']);
  const urls = seen.contents.map(({ url }) => url);
  assert.ok(
    urls.some((url) => url.endsWith('/message')),
    urls.join()
  );
  // The planner's own page waits behind the message and gets nothing.
  const page = seen.contents.find(({ url }) => url.endsWith('this-mac/'));
  assert.ok(page);
  const call = (name: string, value: object) =>
    page.ipc.handlers.get('this-mac:call')?.(
      { senderFrame: page.mainFrame },
      name,
      value
    ) as Promise<{ ok: boolean }>;
  assert.equal((await call('tasks', { show: 'open' })).ok, false);
  const list = { kind: 'list', fields: { name: 'Lost' } };
  assert.equal((await call('add', list)).ok, false);
  assert.deepEqual(Object.keys(snapshot(mac.root)), before);
});
