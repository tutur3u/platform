import assert from 'node:assert/strict';
import fs, { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { app, dialog, Menu, own, seen, session } from './fake-electron.ts';
import { startMain } from './main-help.ts';
import { temporary } from './this-mac-help.ts';

type Item = { label?: string; submenu?: Item[]; click?: () => void };
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1];

test('a page saves only where the person chose, while the app stays', async (t) => {
  // An app that was built with a page of its own.
  const read = fs.readFileSync;
  const withPages = (...given: Parameters<typeof read>) =>
    `${given[0]}`.endsWith('/pages/apps.json') ? '["tools"]' : read(...given);
  t.mock.method(fs, 'readFileSync', withPages);
  syncBuiltinESMExports();
  const website = session.fromPartition;
  session.fromPartition = (name) =>
    name === 'persist:tuturuuu-pages' ? own : website(name);
  let menu: Item[] = [];
  Object.assign(Menu, {
    buildFromTemplate(template: Item[]) {
      menu = template;
      return {};
    },
  });
  await startMain(t);
  const items = (list = menu): Item[] =>
    list.flatMap((item) => [item, ...items(item.submenu ?? [])]);
  // Settings reaches no files, so this takes the page of an app.
  items()
    .find(({ label }) => label === 'Apps')
    ?.click?.();
  await sleep(20);
  const page = seen.contents.find(({ url }) =>
    url.startsWith('tuturuuu-pages://')
  );
  const window = seen.windows.find(({ destroyed }) => !destroyed);
  assert.ok(page && window);
  const asking = { senderFrame: page.mainFrame };

  const folder = temporary(t);
  const path = join(folder, 'QR code.png');
  /** Somebody clicks "Save", and macOS gives the place after `first`. */
  const save = (first: () => void) => {
    t.mock.method(dialog, 'showSaveDialog', async () => {
      first();
      return { canceled: false, filePath: path };
    });
    page.emit('before-mouse-event', {}, { type: 'mouseDown' });
    const file = { name: 'QR code', kind: 'png', bytes: Uint8Array.from(PNG) };
    return page.ipc.handlers.get('pages:own')?.(asking, 'saveFile', file);
  };
  /** The page keeps something unsaved, so the person stays. */
  const stay = async () => {
    await sleep(20);
    const number = page.last.get('pages:save')?.[0];
    page.ipc.emit('pages:saved', asking, number, false);
    await sleep(20);
    assert.equal(window.destroyed, false);
  };
  const ways = [
    async () => void app.emit('before-quit'),
    async () => window.close(),
  ];
  for (const older of [null, 'older'])
    for (const [index, way] of ways.entries()) {
      if (older) writeFileSync(path, older);
      const answer = await save(() => void way());
      // The page says that nothing was saved.
      assert.deepEqual(answer, { ok: false, why: 'failed' });
      assert.deepEqual(readdirSync(folder), older ? ['QR code.png'] : []);
      if (older) assert.equal(readFileSync(path, 'utf8'), older);
      if (index === 1) await stay();
    }
  // Nobody has left after all, so the next place counts again.
  assert.deepEqual(await save(() => {}), { ok: true, value: 'saved' });
  assert.deepEqual([...readFileSync(path)], PNG);
  assert.deepEqual(readdirSync(folder), ['QR code.png']);
});
