import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { app, autoUpdater, net, seen, signIn } from './fake-electron.ts';
import { startMain } from './main-help.ts';

test('nobody is asked about an update while they are in a call', async (t) => {
  const updateTo = { version: '1.0.1', pub_date: new Date().toISOString() };
  const list = {
    currentRelease: '1.0.1',
    releases: [{ version: '1.0.1', updateTo }],
  };
  Object.assign(app, { getVersion: () => '1.0.0' });
  Object.assign(net, {
    fetch: async () => ({ ok: true, text: async () => JSON.stringify(list) }),
  });
  await signIn('anna');
  await startMain(t);
  await signIn('anna');
  const page = seen.contents.find(({ url }) =>
    url.startsWith('https://tuturuuu.com/')
  );
  assert.ok(page);
  const boxes = () => seen.boxes.map(({ message }) => message);
  seen.button = 1;

  page.arrive('https://tuturuuu.com/meet/r/abc-defg-hij');
  // The updater can't do its work, so the app would offer the download.
  autoUpdater.emit('error', new Error('no connection'));
  await sleep(5);
  assert.deepEqual(boxes(), []);
  page.arrive('https://tuturuuu.com/personal');
  autoUpdater.emit('error', new Error('no connection'));
  await sleep(5);
  assert.deepEqual(boxes(), ['A new version is ready']);

  page.arrive('https://tuturuuu.com/vi/meet/r/abc-defg-hij');
  autoUpdater.emit('update-downloaded');
  app.emit('did-become-active');
  await sleep(5);
  assert.equal(boxes().length, 1);
  // It comes with the next return to the app, not a day later.
  page.arrive('https://tuturuuu.com/personal');
  app.emit('did-become-active');
  await sleep(5);
  assert.deepEqual(boxes().slice(1), ['An update is ready']);
});
