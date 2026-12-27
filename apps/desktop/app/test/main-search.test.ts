import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  type FakeContents,
  Menu,
  powerMonitor,
  seen,
} from './fake-electron.ts';
import { BUILD, startWithPages } from './news-help.ts';

type Item = { label?: string; submenu?: Item[]; click?: () => void };
/** Stands in no text of the app, so any file that has it got it from the box. */
const RARE = 'zqxwvkjrare';

function filesIn(folder: string): string[] {
  return readdirSync(folder).flatMap((name) => {
    const path = join(folder, name);
    return statSync(path).isDirectory() ? filesIn(path) : [path];
  });
}

test('the box searches the planner, and the lock ends it with all it knew', async (t) => {
  let menu: Item[] = [];
  Object.assign(Menu, {
    buildFromTemplate(template: Item[]) {
      menu = template;
      return {};
    },
  });
  const said: unknown[] = [];
  for (const way of ['log', 'warn', 'error', 'info'] as const)
    t.mock.method(console, way, (...given: unknown[]) => said.push(...given));
  let folder = '';
  const { places } = await startWithPages(t, (at) => {
    folder = at;
    writeFileSync(join(at, 'started'), '');
    writeFileSync(join(at, 'labs.json'), '{"search":true}');
    writeFileSync(join(at, 'news.json'), JSON.stringify({ build: BUILD.at }));
    writeFileSync(
      join(at, 'app-lock.json'),
      '{"on":true,"after":5,"offered":true}'
    );
  });
  const items = (list = menu): Item[] =>
    list.flatMap((item) => [item, ...items(item.submenu ?? [])]);
  const entry = () => items().find(({ label }) => label === 'Search');
  const boxes = () =>
    seen.contents.filter(
      ({ destroyed, preferences, url }) =>
        !destroyed &&
        preferences.partition !== 'app-lock' &&
        /#.search$/.test(url)
    );
  const ask = (page: FakeContents, name: string, value: unknown) =>
    page.ipc.handlers.get('pages:own')?.(
      { senderFrame: page.mainFrame },
      name,
      value
    ) as Promise<{ ok: boolean; why?: string; value?: { name: string }[] }>;
  const open = async () => {
    entry()?.click?.();
    await sleep(50);
    const [page, more] = boxes();
    assert.ok(page);
    assert.equal(more, undefined);
    return page;
  };

  // Locked from the start: the menu has no such entry.
  assert.equal(entry(), undefined);
  seen.proofs.at(-1)?.(true);
  await sleep(200);

  const first = await open();
  const found = await ask(first, 'search.here', { typed: 'rice' });
  assert.deepEqual(
    found.value?.map(({ name }) => name),
    ['Rice']
  );
  const none = await ask(first, 'search.here', { typed: RARE });
  assert.deepEqual(none, { ok: true, value: [] });
  // Without a click nothing opens.
  const [rice] = (found.value ?? []) as { id?: string }[];
  const chosen = { kind: 'task', id: rice?.id };
  assert.equal((await ask(first, 'search.open', chosen)).ok, false);
  assert.equal(boxes().length, 1);
  first.emit('before-mouse-event', {}, { type: 'mouseDown' });
  assert.equal((await ask(first, 'search.open', chosen)).ok, true);
  await sleep(50);
  assert.equal(boxes().length, 0);

  // An answer that is on its way at the lock is never given.
  const second = await open();
  const late = ask(second, 'search.here', { typed: 'rice' });
  powerMonitor.emit('lock-screen');
  assert.equal(second.destroyed, true);
  assert.equal((await late).ok, false);
  assert.equal((await late).value, undefined);
  assert.equal((await ask(second, 'search.here', { typed: 'rice' })).ok, false);
  assert.equal(entry(), undefined);
  assert.ok(!places().includes('/search'));
  seen.proofs.at(-1)?.(false);

  const files = filesIn(folder);
  assert.ok(files.length > 3);
  for (const path of files) assert.ok(!readFileSync(path).includes(RARE), path);
  assert.ok(!said.map(String).join().includes(RARE));
});
