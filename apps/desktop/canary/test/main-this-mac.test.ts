import assert from 'node:assert/strict';
import { basename, join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { DATA_NAME } from '../src/main/config.ts';
import { app, own, seen, started } from './fake-electron.ts';
import { startMain } from './main-help.ts';
import { snapshot } from './this-mac-help.ts';

test('the released app starts with the planner that is there', async (t) => {
  const { mac, before, asked } = await startMain(t);
  assert.equal(started.name, DATA_NAME);
  assert.equal(basename(started.userData), DATA_NAME);

  const page = seen.contents.find(({ url }) => url.endsWith('this-mac/'));
  assert.ok(page, seen.contents.map(({ url }) => url).join());
  const call = (name: string, value: object = {}) =>
    page.ipc.handlers.get('this-mac:call')?.(
      { senderFrame: page.mainFrame },
      name,
      value
    ) as Promise<{ ok: boolean; value: { name: string }[] }>;
  // What Home asks for as soon as it has loaded, while macOS still checks.
  const range = { from: 0, to: 1, first: '2026-12-24', last: '2026-12-24' };
  const [tasks, events, lists] = await Promise.all([
    call('tasks', { show: 'open' }),
    call('events', range),
    call('lists'),
  ]);
  await sleep(200);
  const names = ({ value }: typeof tasks) => value.map(({ name }) => name);
  assert.ok(tasks.ok && events.ok && lists.ok);
  assert.deepEqual(names(tasks), ['Rice']);
  // And later too: nothing has turned "ready" into "could not be checked".
  assert.deepEqual(names(await call('tasks', { show: 'open' })), ['Rice']);
  // First to choose the folder, then for the planner.
  assert.deepEqual(asked, ['/bin/ps', '/bin/ps', '/usr/bin/codesign']);
  const message = seen.contents.find(({ url }) => url.endsWith('/message'));
  assert.equal(message, undefined);
  assert.equal(own.protocol.isProtocolHandled(), true);

  // Quitting folds everything into the one file again.
  app.emit('will-quit', { preventDefault() {} });
  assert.deepEqual(Object.keys(snapshot(mac.root)), before);
  assert.ok(before.some((name) => name.endsWith(join('mac.db'))));
});
