import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { aDev, DEV, keychainUses } from './dev-help.ts';
import { app, dialog, powerMonitor, seen, started } from './fake-electron.ts';

test('Dev starts locked, says what it is for once, and has an empty planner', async (t) => {
  const { folder } = aDev(t);
  writeFileSync(
    join(folder, 'app-lock.json'),
    '{"on":true,"after":5,"offered":true}'
  );
  for (const name of Object.keys(process.env))
    if (/^(?:NODE|ELECTRON|DYLD)_/.test(name)) delete process.env[name];
  t.mock.method(globalThis, 'setInterval', () => ({ unref() {} }));
  /** The box stays until somebody answers it or the app locks. */
  const boxes: { locked: boolean; answer: () => void }[] = [];
  t.mock.method(
    dialog,
    'showMessageBox',
    async (_window: unknown, box: { message: string; signal: AbortSignal }) => {
      assert.match(box.message, /Tuturuuu \(Dev\) is for trying things out/);
      await new Promise<void>((resolve) => {
        const shown = { locked: false, answer: resolve };
        boxes.push(shown);
        box.signal.addEventListener('abort', () => {
          shown.locked = true;
          resolve();
        });
      });
      return { response: 0 };
    }
  );
  await import('../src/main/main.ts');
  t.after(() => {
    app.emit('will-quit', { preventDefault() {} });
    for (const window of seen.windows) window.destroy();
    for (const contents of seen.contents) contents.close();
  });
  await sleep(20);
  assert.equal(started.name, DEV.data);
  assert.equal(started.userData, folder);
  const noted = join(folder, 'dev-introduced');
  const unlock = async () => {
    seen.proofs.at(-1)?.(true);
    await sleep(200);
  };

  // Only the bare window of the lock is there.
  assert.equal(boxes.length, 0);
  await unlock();
  assert.equal(boxes.length, 1);

  // Locked before an answer: it goes, and comes back after the lock.
  powerMonitor.emit('lock-screen');
  await sleep(20);
  assert.equal(boxes[0]?.locked, true);
  assert.equal(boxes.length, 1);
  assert.equal(existsSync(noted), false);
  powerMonitor.emit('unlock-screen');
  await unlock();
  assert.equal(boxes.length, 2);
  boxes[1]?.answer();
  await sleep(20);
  assert.equal(existsSync(noted), true);
  powerMonitor.emit('lock-screen');
  powerMonitor.emit('unlock-screen');
  await unlock();
  assert.equal(boxes.length, 2);

  // Not in a new window either.
  const open = () => seen.windows.filter(({ destroyed }) => !destroyed);
  const [old] = open();
  old?.destroy();
  old?.emit('closed');
  app.emit('activate');
  await sleep(200);
  assert.equal(open().length, 1);
  assert.notEqual(open()[0], old);
  assert.equal(boxes.length, 2);

  const page = seen.contents.findLast(({ url }) => url.endsWith('this-mac/'));
  assert.ok(page, seen.contents.map(({ url }) => url).join());
  const tasks = (await page.ipc.handlers.get('this-mac:call')?.(
    { senderFrame: page.mainFrame },
    'tasks',
    { show: 'open' }
  )) as { ok: boolean; value: unknown[] };
  assert.deepEqual([tasks.ok, tasks.value], [true, []]);
  assert.deepEqual(keychainUses, []);
});
