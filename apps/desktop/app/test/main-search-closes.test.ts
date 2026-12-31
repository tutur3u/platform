import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  app,
  type FakeContents,
  Menu,
  ownOfSearch,
  seen,
  signIn,
} from './fake-electron.ts';
import { BUILD, startWithTasks } from './news-help.ts';

type Item = { label?: string; submenu?: Item[]; click?: () => void };

test('another account or planner closes the box with all it found', async (t) => {
  let menu: Item[] = [];
  Object.assign(Menu, {
    buildFromTemplate(template: Item[]) {
      menu = template;
      return {};
    },
  });
  await startWithTasks(t, (at) => {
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
  const boxes = () =>
    seen.contents.filter(
      ({ destroyed, preferences, url }) =>
        !destroyed &&
        preferences.partition !== 'app-lock' &&
        /#.search$/.test(url)
    );
  const find = (page: FakeContents) =>
    page.ipc.handlers.get('pages:own')?.(
      { senderFrame: page.mainFrame },
      'search.here',
      { typed: 'rice' }
    ) as Promise<{ ok: boolean; value?: { name: string }[] }>;
  const openBox = () =>
    items()
      .find(({ label }) => label === 'Search')
      ?.click?.();
  /** Opens the box and finds the task, so it has something to lose. */
  const openAndFind = async () => {
    openBox();
    await sleep(50);
    const [page, more] = boxes();
    assert.ok(page);
    assert.equal(more, undefined);
    const { value } = await find(page);
    assert.deepEqual(
      value?.map(({ name }) => name),
      ['Rice']
    );
    return page;
  };
  const isGone = async (page: FakeContents, cleared: number) => {
    assert.equal(page.destroyed, true);
    assert.deepEqual(boxes(), []);
    assert.equal(ownOfSearch.cleared, cleared + 1);
    const late = await find(page);
    assert.equal(late.ok, false);
    assert.equal(late.value, undefined);
  };
  seen.proofs.at(-1)?.(true);
  await sleep(200);

  // At once, while nobody can tell yet who it is going to be.
  const nobodys = await openAndFind();
  let { cleared } = ownOfSearch;
  let change = signIn('anna');
  assert.equal(nobodys.destroyed, true);
  await isGone(nobodys, cleared);
  await change;

  // From one person to another. A box opened in between goes as well.
  const annas = await openAndFind();
  ({ cleared } = ownOfSearch);
  change = signIn('binh');
  assert.equal(annas.destroyed, true);
  await isGone(annas, cleared);
  openBox();
  await sleep(20);
  const [between] = boxes();
  assert.ok(between);
  ({ cleared } = ownOfSearch);
  await change;
  await isGone(between, cleared);

  // The app lets go of the planner. An answer that is on its way never comes.
  const last = await openAndFind();
  ({ cleared } = ownOfSearch);
  const late = find(last);
  app.emit('will-quit', { preventDefault() {} });
  assert.equal(last.destroyed, true);
  assert.equal((await late).value, undefined);
  await isGone(last, cleared);
});
