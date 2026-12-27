import assert from 'node:assert/strict';
import test from 'node:test';
import type { KeptApps } from '../src/main/kept-apps.ts';
import {
  anna,
  at,
  ben,
  FakePage,
  launch,
  MAX_OPEN_APPS,
  setUp,
} from './fake-pages.ts';

test('a visited app comes back without loading, where it was left', async () => {
  const { apps, front, click, pages, waiting } = setUp();
  const home = front();
  await click(launch('/finance/personal'));
  const finance = front();
  assert.notEqual(finance, home);
  finance.moveTo(at('/finance/personal/transactions?page=3'));
  await click(launch('/personal'));
  assert.equal(front(), home);
  assert.equal(home.loads.length, 1);
  await click(launch('/finance/personal'));
  assert.equal(front(), finance);
  assert.deepEqual(finance.loads, [launch('/finance/personal')]);
  assert.equal(apps.size, 2);
  assert.equal(pages.length, 2);
  assert.deepEqual(waiting, [true, false]);
});

test('the old app stays in front until the new one has drawn', async () => {
  const { apps, front, pages, waiting } = setUp();
  const home = front();
  assert.ok(apps.navigate(home, launch('/drive/personal')));
  assert.equal(front(), home);
  assert.deepEqual(waiting, [true]);
  await pages[1]?.draw();
  assert.equal(front(), pages[1]);
});

test('a second click wins over a slower first one', async () => {
  const { apps, front, pages } = setUp();
  const home = front();
  apps.navigate(home, launch('/drive/personal'));
  apps.navigate(home, launch('/finance/personal'));
  await pages[1]?.draw();
  assert.equal(front(), home);
  await pages[2]?.draw();
  assert.equal(front(), pages[2]);
});

test('a link to one exact page loads it in the kept app', async () => {
  const { front, click } = setUp();
  await click(launch('/finance/personal'));
  const finance = front();
  await click(launch('/personal'));
  await click(at('/finance/personal/transactions/7'));
  assert.equal(front(), finance);
  assert.equal(finance.loads.at(-1), at('/finance/personal/transactions/7'));
});

test('the profile and the accounts open over Home from another app', async () => {
  const over = (tab: string) =>
    at(`/personal?settingsDialog=open&settingsTab=${tab}`);
  const { front, click, pages } = setUp();
  const home = front();
  for (const address of [over('profile'), over('accounts')]) {
    await click(launch('/mail/personal'));
    assert.notEqual(front(), home);
    await click(address);
    assert.equal(front(), home);
    assert.equal(home.loads.at(-1), address);
  }
  // It is still open there, so nothing loads.
  const { length } = home.loads;
  await click(launch('/mail/personal'));
  await click(over('accounts'));
  assert.equal(front(), home);
  assert.equal(home.loads.length, length);
  // Home itself comes back as it was left, and so does an app with a filter.
  await click(launch('/mail/personal'));
  await click(launch('/personal'));
  assert.equal(home.loads.length, length);
  assert.equal(pages.length, 2);
});

test('signing out closes every kept app and reloads the one in front', async () => {
  const { apps, front, click, pages } = setUp();
  await click(launch('/finance/personal'));
  await click(launch('/drive/personal'));
  apps.identityUnknown();
  apps.identitySettled(null, anna);
  assert.deepEqual(
    pages.map(({ closed }) => closed),
    [true, true, false]
  );
  assert.equal(front().reloads, 1);
  assert.equal(apps.size, 1);
});

test('another account, session or assurance level closes every kept app', async () => {
  for (const next of [
    ben,
    { ...anna, session: '9/aal1' },
    { ...anna, session: '1/aal2' },
  ]) {
    const { apps, front, click, pages } = setUp();
    await click(launch('/finance/personal'));
    apps.identitySettled(next, anna);
    assert.equal(pages[0]?.closed, true);
    assert.equal(front().reloads, next.person === anna.person ? 0 : 1);
  }
});

test('no kept page is shown while the sign-in is unknown or unreadable', async () => {
  for (const unreadable of [false, true]) {
    const { apps, front, click, pages } = setUp();
    await click(launch('/finance/personal'));
    apps.identityUnknown();
    if (unreadable) apps.identitySettled(undefined, anna);
    assert.equal(apps.navigate(front(), launch('/personal')), false);
    assert.equal(front(), pages[1]);
    assert.equal(front().reloads, 0);
  }
});

test('a renewed sign-in of the same session keeps the apps', async () => {
  const { apps, click, pages } = setUp();
  await click(launch('/finance/personal'));
  apps.identityUnknown();
  apps.identitySettled({ ...anna }, anna);
  await click(launch('/personal'));
  assert.equal(apps.active, pages[0]);
  assert.equal(pages[0]?.closed, false);
});

test('a page loaded under an older sign-in is never shown again', async () => {
  const { apps, front, pages } = setUp();
  apps.navigate(front(), launch('/finance/personal'));
  apps.identitySettled(ben, anna);
  await pages[1]?.draw();
  assert.equal(pages[1]?.closed, true);
  assert.equal(front(), pages[0]);
});

test('another workspace closes every kept app', async () => {
  const inside = setUp();
  await inside.click(launch('/finance/personal'));
  await inside.click(at('/finance/w2'));
  assert.equal(inside.pages[0]?.closed, true);
  assert.equal(inside.apps.size, 1);

  const across = setUp();
  await across.click(launch('/finance/personal'));
  await across.click(launch('/drive/w2'));
  assert.equal(across.pages[0]?.closed, true);
  assert.equal(across.apps.size, 1);
});

test('a sign-in page in front closes every kept app', async () => {
  const { apps, front, click, pages } = setUp();
  await click(launch('/finance/personal'));
  front().moveTo(at('/login'));
  apps.arrived(front(), true);
  assert.equal(pages[0]?.closed, true);
});

test('leaving Meet closes its page, so the call ends', async () => {
  const { apps, front, click, pages } = setUp();
  await click(launch('/meet/personal'));
  const meet = front();
  assert.equal(pages[0]?.closed, false);
  await click(launch('/personal'));
  assert.equal(front(), pages[0]);
  assert.equal(meet.closed, true);
  assert.equal(apps.size, 1);
});

test('apps make room when memory is short, but unsaved text keeps its page', async () => {
  const { front, click, pages, settle } = setUp();
  await click(launch('/finance/personal'));
  front().unsaved = true;
  for (const app of ['drive', 'calendar', 'mail', 'contacts', 'tasks'])
    await click(launch(`/${app}/personal`));
  await settle();
  assert.deepEqual(
    pages.map(({ closed }) => closed),
    [true, false, true, true, false, false, false]
  );
});

test('an app that made room comes back where it was, with its last look', async () => {
  const { apps, front, click, pages, pictures, settle } = setUp(
    at('/docs/personal')
  );
  const { look } = front();
  front().moveTo(at('/docs/personal/7'));
  for (const app of ['finance', 'drive', 'calendar', 'tasks'])
    await click(launch(`/${app}/personal`));
  await settle();
  assert.equal(pages[0]?.closed, true);
  pictures.length = 0;
  apps.open(launch('/docs/personal'));
  assert.equal(pages.at(-1)?.url(), at('/docs/personal/7'));
  assert.deepEqual(pictures, [look]);
  await pages.at(-1)?.draw();
  assert.equal(front(), pages.at(-1));
  assert.deepEqual(pictures, [look, null]);
});

test('a last look never outlives the sign-in or the workspace', async () => {
  for (const change of [
    (apps: KeptApps) => apps.identitySettled(null, anna),
    (apps: KeptApps) => apps.identitySettled(ben, anna),
    (apps: KeptApps) =>
      apps.identitySettled({ ...anna, session: '9/aal1' }, anna),
    (apps: KeptApps, front: FakePage) => {
      front.moveTo(at('/tasks/w2/tasks'));
      apps.arrived(front, true);
      front.moveTo(at('/tasks/personal/tasks'));
      apps.arrived(front, true);
    },
  ]) {
    const { apps, front, click, pages, pictures, settle } = setUp(
      at('/docs/personal')
    );
    front().moveTo(at('/docs/personal/7'));
    for (const app of ['finance', 'drive', 'calendar', 'tasks'])
      await click(launch(`/${app}/personal`));
    await settle();
    assert.equal(pages[0]?.closed, true);
    pictures.length = 0;
    change(apps, front());
    apps.identitySettled(anna);
    apps.arrived(front(), true);
    apps.open(launch('/docs/personal'));
    assert.equal(pages.at(-1)?.url(), launch('/docs/personal'));
    assert.deepEqual(
      pictures.filter((picture) => picture),
      []
    );
  }
});

test('the most used apps load ahead while memory lasts', async () => {
  const ahead = ['meet', 'tasks', 'mail', 'drive', 'docs'].map((app) =>
    launch(`/${app}/personal`)
  );
  const { apps, front, pages, settle } = setUp(at('/personal'), ahead);
  const home = front();
  await settle();
  // Nothing competes with the first page.
  assert.equal(pages.length, 1);
  await home.draw();
  await settle();
  // Meet may not load for nobody.
  assert.equal(pages.length, 3);
  assert.equal(pages[1]?.url(), launch('/tasks/personal'));
  assert.equal(pages[2]?.url(), launch('/mail/personal'));
  for (const page of pages.slice(1, 3)) await page.finishLoading();
  await settle();
  await pages[3]?.finishLoading();
  await settle();
  // None of them may believe that someone sees it.
  assert.deepEqual(
    pages.map(({ hidden }) => hidden),
    [false, true, true, true]
  );
  assert.equal(pages.length, MAX_OPEN_APPS);
  assert.equal(front(), home);
  // Nobody has been there, so "back" does not lead there.
  assert.equal(apps.back(), false);
  assert.ok(apps.navigate(home, launch('/tasks/personal')));
  await pages[1]?.draw();
  assert.equal(front(), pages[1]);
  assert.equal(pages[1]?.loads.length, 1);
  assert.equal(apps.back(), true);
  assert.equal(front(), home);
});

test('four apps load ahead at a time, the next once one is ready', async () => {
  const ahead = ['tasks', 'mail', 'drive', 'docs', 'finance', 'forms'].map(
    (app) => launch(`/${app}/personal`)
  );
  const { front, pages, settle } = setUp(at('/personal'), ahead, 20);
  await front().draw();
  await settle();
  assert.equal(pages.length, 1 + 4);
  await pages[3]?.finishLoading();
  await settle();
  assert.equal(pages.length, 1 + 5);
  assert.equal(pages[5]?.url(), launch('/finance/personal'));
});

test('what loaded ahead goes with the sign-in and the workspace', async () => {
  const ahead = [launch('/tasks/personal'), launch('/mail/personal')];
  for (const next of [null, ben]) {
    const { apps, front, pages, settle } = setUp(at('/personal'), ahead);
    await front().draw();
    await settle();
    await pages[1]?.finishLoading();
    await settle();
    assert.equal(pages.length, 3);
    apps.identityUnknown();
    await settle();
    apps.identitySettled(next, anna);
    assert.deepEqual(
      pages.map(({ closed }) => closed),
      [false, true, true]
    );
  }
  const { apps, front, pages, settle } = setUp(at('/personal'), ahead);
  await front().draw();
  await settle();
  await pages[1]?.finishLoading();
  front().moveTo(at('/w2'));
  apps.arrived(front(), true);
  assert.equal(pages[1]?.closed, true);
});

test('an app that sends the person elsewhere does not stay loaded', async () => {
  const ahead = [launch('/tasks/personal')];
  const { apps, front, pages, settle } = setUp(at('/personal'), ahead);
  await front().draw();
  await settle();
  pages[1]?.moveTo(at('/finance/personal'));
  await pages[1]?.finishLoading();
  await settle();
  assert.equal(pages[1]?.closed, true);
  assert.equal(pages.length, 2);
  assert.equal(apps.size, 1);
});

test('no app loads ahead during a call or once the window is gone', async () => {
  const ahead = [launch('/tasks/personal')];
  const call = setUp(at('/meet/r/abc-defg-hij'), ahead);
  await call.front().draw();
  await call.settle();
  assert.equal(call.pages.length, 1);
  const gone = setUp(at('/personal'), ahead);
  await gone.front().draw();
  gone.apps.stop();
  await gone.settle();
  assert.equal(gone.pages.length, 1);
});

test('resting on a launcher link loads that app ahead, and only that', async () => {
  const { apps, front, click, pages, runTimers } = setUp();
  apps.hover(front(), at('/finance/personal'));
  apps.hover(front(), launch('/meet/personal'));
  apps.hover(front(), launch('/drive/w2'));
  runTimers();
  assert.equal(pages.length, 1);
  apps.hover(front(), launch('/drive/personal'));
  apps.hover(front(), '');
  runTimers();
  assert.equal(pages.length, 1);
  apps.hover(front(), launch('/drive/personal'));
  runTimers();
  assert.equal(pages.length, 2);
  await click(launch('/drive/personal'));
  assert.equal(front(), pages[1]);
  assert.equal(pages[1]?.loads.length, 1);
  runTimers();
  assert.equal(pages[1]?.closed, false);
});

test('only the last link the pointer rested on goes on loading', async () => {
  const { apps, front, pages, runTimers } = setUp();
  apps.hover(front(), launch('/meet/personal'));
  runTimers();
  assert.equal(pages.length, 1);
  apps.hover(front(), launch('/drive/personal'));
  runTimers();
  apps.hover(front(), launch('/mail/personal'));
  runTimers();
  assert.equal(pages[1]?.closed, true);
  await pages[2]?.finishLoading();
  apps.hover(front(), launch('/docs/personal'));
  runTimers();
  assert.equal(pages[2]?.closed, false);
  assert.equal(pages[2]?.hidden, true);
});

test('nothing loads ahead while this Mac is chosen, and the list goes on after it', async () => {
  const ahead = ['drive', 'docs', 'finance', 'forms', 'mail', 'contacts'].map(
    (app) => launch(`/${app}/personal`)
  );
  const { apps, front, click, pages, settle } = setUp(
    at('/personal'),
    ahead,
    20
  );
  await click(launch('/tasks/personal'));
  const opened = pages.slice(0, 2);
  for (const page of opened) page.unsaved = true;
  await settle();
  assert.equal(pages.length, 2 + 4);
  // One of them is ready, and the others are on their way.
  await pages[2]?.finishLoading();
  apps.leave();
  assert.deepEqual(
    pages.map(({ closed }) => closed),
    [false, false, true, true, true, true]
  );
  for (const page of pages.slice(3)) await page.finishLoading();
  await settle();
  apps.hover(front(), launch('/drive/personal'));
  await settle();
  apps.identitySettled({ ...anna }, anna);
  await settle();
  assert.equal(pages.length, 6);

  apps.comeBack(null);
  await settle();
  assert.equal(front(), opened[1]);
  assert.deepEqual(
    pages.slice(6).map((page) => page.url()),
    ahead.slice(0, 4)
  );
  assert.ok(opened.every(({ closed }) => !closed));
});

test('an app still opening stops when this Mac is chosen', async () => {
  const { apps, front, pages, settle, waiting } = setUp();
  const home = front();
  apps.navigate(home, launch('/drive/personal'));
  apps.navigate(home, launch('/finance/personal'));
  apps.leave();
  assert.deepEqual(
    pages.map(({ closed }) => closed),
    [false, true, true]
  );
  assert.equal(waiting.at(-1), false);
  await settle();
  assert.equal(pages.length, 3);
  apps.comeBack(launch('/drive/personal'));
  await pages[3]?.draw();
  assert.equal(front(), pages[3]);
  assert.deepEqual(front().loads, [launch('/drive/personal')]);
});

test('short memory still closes an app while this Mac is chosen', async () => {
  const { apps, front, click, pages, settle } = setUp(at('/personal'), [], 1);
  await click(launch('/drive/personal'));
  apps.leave();
  await settle();
  assert.equal(pages[0]?.closed, true);
  assert.equal(front(), pages[1]);
  assert.equal(front().closed, false);
});

test('apps load ahead again once the person stays on a page of the website', async () => {
  const ahead = [launch('/drive/personal')];
  const { apps, front, pages, settle } = setUp(at('/personal'), ahead);
  await front().draw();
  apps.leave();
  await settle();
  assert.equal(pages.length, 1);
  apps.stayOn(front());
  await settle();
  assert.equal(pages.length, 2);
});
