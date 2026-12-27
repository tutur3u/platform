import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { SESSION_PARTITION } from '../src/main/config.ts';
import { whileOpenNow } from '../src/main/lock/state.ts';
import { app, Menu, own, powerMonitor, seen, shell } from './fake-electron.ts';
import { startMain } from './main-help.ts';

type Item = {
  label?: string;
  role?: string;
  accelerator?: string;
  submenu?: Item[];
  click?: () => void;
};

test('a locked app opens nothing before macOS says yes', async (t) => {
  let menu: Item[] = [];
  Object.assign(Menu, {
    buildFromTemplate(template: Item[]) {
      menu = template;
      return {};
    },
  });
  const items = (list = menu): Item[] =>
    list.flatMap((item) => [item, ...items(item.submenu ?? [])]);
  const click = (label: string) =>
    items()
      .find((item) => item.label === label)
      ?.click?.();
  const links: string[] = [];
  t.mock.method(shell, 'openExternal', async (url: string) => {
    links.push(url);
  });
  const pages = () =>
    seen.contents.filter(
      ({ destroyed, preferences }) =>
        !destroyed && preferences.partition !== 'app-lock'
    );
  const windows = () => seen.windows.filter(({ destroyed }) => !destroyed);

  const { mac, asked } = await startMain(t, {}, (folder) =>
    writeFileSync(
      join(folder, 'app-lock.json'),
      '{"on":true,"after":5,"offered":true}'
    )
  );

  // One bare window. No page, and nobody has touched the planner or its key.
  assert.equal(windows().length, 1);
  assert.equal(pages().length, 0);
  // Only how the app was started, which chooses its folder.
  assert.deepEqual(asked, ['/bin/ps']);
  assert.equal(own.protocol.isProtocolHandled(), false);
  const roles = items().flatMap(({ role }) => role ?? []);
  assert.ok(!roles.some((role) => /edit|view|devtools|reload/i.test(role)));
  assert.deepEqual(
    items()
      .filter(({ click }) => click)
      .map(({ label }) => label),
    ['Unlock…']
  );

  // Links and a second start wait; the newest one counts.
  const link = (path: string) =>
    app.emit(
      'open-url',
      { preventDefault() {} },
      `com.tuturuuu.desktop.nightly://open/${path}`
    );
  link('mail');
  link('drive');
  app.emit('second-instance', {}, []);
  app.emit('activate');
  await sleep(10);
  assert.equal(windows().length, 1);
  assert.equal(pages().length, 0);

  // It asked by itself when the window came to the front.
  assert.equal(seen.proofs.length, 1);
  seen.proofs[0]?.(false);
  await sleep(10);
  assert.equal(pages().length, 0);
  click('Unlock…');
  assert.equal(seen.proofs.length, 2);
  seen.proofs[1]?.(true);
  await sleep(200);
  assert.equal(windows().length, 1);
  assert.ok(pages().length > 0);
  assert.ok(asked.length > 1);
  // Nobody is signed in, so the link asks first, on this Mac.
  assert.equal(
    pages().some(
      ({ preferences: { partition } }) => partition === SESSION_PARTITION
    ),
    false
  );
  assert.ok(items().some(({ label }) => label === 'Lock Now'));

  // Tools that were open go, and new ones too.
  const [page] = pages();
  assert.ok(page);
  app.emit('web-contents-created', {}, page);
  page.tools = true;
  powerMonitor.emit('lock-screen');
  assert.equal(page.tools, false);
  page.tools = true;
  page.emit('devtools-opened');
  assert.equal(page.tools, false);
  assert.ok(!items().some(({ label }) => label === 'Lock Now'));

  // The Mac is unlocked again, and this window was in front all along.
  powerMonitor.emit('unlock-screen');
  assert.equal(seen.proofs.length, 3);
  // It slept meanwhile, so this yes comes too late.
  powerMonitor.emit('suspend');
  seen.proofs[2]?.(true);
  await sleep(10);
  assert.ok(!items().some(({ label }) => label === 'Lock Now'));
  click('Unlock…');
  seen.proofs.at(-1)?.(true);
  await sleep(10);

  // A box held up the whole app for as long as the chosen time.
  assert.ok(items().some(({ label }) => label === 'Lock Now'));
  let now = Date.now();
  const clock = t.mock.method(Date, 'now', () => now);
  const leaves = whileOpenNow(() => {
    now += 5 * 60_000;
    return true;
  }, false);
  clock.mock.restore();
  assert.equal(leaves, false);
  assert.ok(!items().some(({ label }) => label === 'Lock Now'));
  click('Unlock…');
  seen.proofs.at(-1)?.(true);
  await sleep(10);

  // Off needs a proof too, and is kept.
  seen.boxes.length = 0;
  click('Lock Tuturuuu');
  seen.proofs.at(-1)?.(false);
  await sleep(10);
  assert.equal(seen.boxes[0]?.message, 'Nothing was changed');
  const kept = () =>
    JSON.parse(
      readFileSync(join(mac.root, '..', 'app-lock.json'), 'utf8')
    ) as object;
  assert.deepEqual(kept(), { on: true, after: 5, offered: true });
  click('Lock Tuturuuu');
  seen.proofs.at(-1)?.(true);
  await sleep(10);
  assert.deepEqual(kept(), { on: false, after: 5, offered: true });
  powerMonitor.emit('lock-screen');
  assert.ok(items().some(({ label }) => label === 'Lock Now'));
  assert.deepEqual(links, []);

  // Turning it on asks first, and only its own button says yes. Electron takes
  // Return from the first button, and gives Escape to the one that cancels.
  seen.boxes.length = 0;
  const asks = seen.proofs.length;
  seen.button = 0;
  click('Lock Tuturuuu');
  await sleep(10);
  const [offer] = seen.boxes;
  assert.deepEqual(offer?.buttons, ['Cancel', 'Lock Tuturuuu']);
  assert.equal(offer.defaultId, 0);
  assert.equal(offer.cancelId, 0);
  assert.equal(seen.proofs.length, asks);
  seen.button = 1;
  click('Lock Tuturuuu');
  await sleep(10);
  assert.equal(seen.proofs.length, asks + 1);
  assert.equal(seen.reasons.at(-1), 'turn on App Lock');
  assert.deepEqual(kept(), { on: false, after: 5, offered: true });
  seen.proofs.at(-1)?.(true);
  await sleep(10);
  assert.deepEqual(kept(), { on: true, after: 5, offered: true });
});
