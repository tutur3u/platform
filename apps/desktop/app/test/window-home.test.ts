import assert from 'node:assert/strict';
import test from 'node:test';
import { isHome, placeOf } from '../src/main/app-place.ts';
import { app as fakeApp, seen } from './fake-electron.ts';
import { at, launch, openWindow, real, tick } from './window-help.ts';

const HOME = launch('/personal');
const later = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Pages at the root of the website that are neither Home nor in `APEX_APPS`. */
const ROOT_APPS = [
  ['notes', '/personal/notes'],
  ['shortener', '/personal/link-shortener'],
  ['mira', '/mira'],
  ['research', '/research'],
  ['lms', '/lms'],
  ['colab', '/colab'],
] as const;

test('only the first page of a workspace is Home', () => {
  for (const path of ['/personal', '/vi/personal', '/w2', '/personal/'])
    assert.equal(isHome(at(path)), true, path);
  assert.equal(isHome(HOME), true);
  for (const path of [
    '/',
    '/login',
    '/personal/settings',
    '/personal/members',
    '/account/settings',
    '/about',
    '/tasks/personal/tasks',
    ...ROOT_APPS.map(([, address]) => address),
  ]) {
    assert.equal(isHome(at(path)), false, path);
    // The launcher's mark on a link doesn't make a page Home either.
    assert.equal(isHome(launch(path)), false, path);
  }
});

test('apps at the root of the website have a place of their own', () => {
  for (const [app, path] of ROOT_APPS) {
    assert.equal(placeOf(launch(path))?.app, app);
    assert.equal(placeOf(launch(path))?.deep, false);
    assert.equal(placeOf(at(`${path}/7`))?.deep, true, path);
  }
  assert.equal(placeOf(at('/w2/notes'))?.workspace, 'w2');
  assert.equal(placeOf(at('/personal/settings'))?.app, 'platform');
  assert.equal(placeOf(at('/about/notes'))?.app, 'platform');
});

test('Home comes back from every app, and each app keeps its page', async (t) => {
  const { app, marked, page, press, web } = await openWindow(t);
  const paths = [
    ...ROOT_APPS.map(([name, path]) => [name, path] as const),
    ['drive', '/drive/personal'] as const,
  ];
  for (const [index, [name, path]] of paths.entries()) {
    const other = index + 1;
    app.apps.openWeb(launch(path));
    await tick();
    await page(other).draw();
    assert.equal(marked().active, name);
    // The person goes on to one page of that app.
    page(other).click(at(`${path}/7`));
    press('platform');
    await tick();
    page(0).ipc.emit('page:shown');
    assert.equal(marked().active, 'platform', name);
    assert.equal(page(0).url, at('/personal'));
    assert.equal(await app.inFront(real(page(0))), true, name);
    app.apps.openWeb(launch(path));
    await tick();
    page(other).ipc.emit('page:shown');
    assert.equal(page(other).url, at(`${path}/7`));
    assert.equal(await app.inFront(real(page(other))), true, name);
  }
  assert.equal(web().length, paths.length + 1);
});

test('Home leaves a page of the website that is not Home', async (t) => {
  const { page, press, web } = await openWindow(t, at('/personal/settings'));
  press('platform');
  await tick();
  assert.equal(page(0).url, HOME);
  // Already there: a second click loads nothing.
  press('platform');
  await tick();
  assert.equal(page(0).seenAtLoad.length, 2);
  assert.equal(web().length, 1);
});

test('from another app, Home shows only once it is there', async (t) => {
  const { app, page, press } = await openWindow(t, at('/personal/settings'));
  press('drive');
  await tick();
  await page(1).draw();
  press('platform');
  await tick();
  assert.equal(page(0).url, HOME);
  page(0).ipc.emit('page:shown');
  // The settings were drawn long ago; that is no reason to show them.
  assert.equal(
    await Promise.race([app.inFront(real(page(0))), tick()]),
    undefined
  );
  assert.equal(await app.inFront(real(page(1))), true);
  assert.equal(page(0).visible, true);
  await page(0).draw();
  assert.equal(await app.inFront(real(page(0))), true);
});

test('Home asks before unsaved text behind another app is lost', async (t) => {
  const { app, front, page, press } = await openWindow(
    t,
    at('/personal/settings')
  );
  page(0).unsaved = true;
  press('drive');
  await tick();
  await page(1).draw();
  assert.equal(seen.questions, 0);
  seen.answer = 0;
  press('platform');
  await tick();
  assert.equal(seen.questions, 1);
  assert.equal(page(0).unsaved, true);
  assert.equal(page(0).url, at('/personal/settings'));
  assert.equal(await app.inFront(real(page(0))), true);

  press('drive');
  await tick();
  page(1).ipc.emit('page:shown');
  assert.equal(await app.inFront(real(page(1))), true);
  seen.answer = 1;
  press('platform');
  await tick();
  assert.equal(seen.questions, 2);
  // Until Home has drawn, the app before it stays, and Home can draw.
  assert.equal(front(), page(1));
  assert.equal(page(0).visible, true);
  await page(0).draw();
  assert.equal(page(0).url, HOME);
  assert.equal(await app.inFront(real(page(0))), true);
});

test('Home asks before unsaved text in front is lost', async (t) => {
  const { app, page, press } = await openWindow(t, at('/personal/settings'));
  page(0).unsaved = true;
  seen.answer = 0;
  press('platform');
  await tick();
  assert.equal(seen.questions, 1);
  assert.equal(page(0).unsaved, true);
  assert.equal(await app.inFront(real(page(0))), true);
  seen.answer = 1;
  press('platform');
  await tick();
  assert.equal(page(0).url, HOME);
});

test('an exact link asks each time, also after the person stayed', async (t) => {
  const { app, page, press } = await openWindow(t, at('/personal'));
  const profile = at('/personal?settingsDialog=open&settingsTab=profile');
  const members = at('/personal/members');
  const elsewhere = async () => {
    press('drive');
    await tick();
    await page(1).draw();
    page(1).ipc.emit('page:shown');
    assert.equal(await app.inFront(real(page(1))), true);
  };
  page(0).unsaved = true;
  // Chromium may still count the load as running when it is given up.
  page(0).loading = true;
  seen.answer = 0;
  const before = seen.questions;
  for (const [index, link] of [profile, profile, members, members].entries()) {
    await elsewhere();
    app.apps.openWeb(link);
    await tick();
    assert.equal(seen.questions, before + index + 1, link);
    assert.equal(page(0).unsaved, true);
    assert.equal(page(0).url, at('/personal'));
    assert.equal(await app.inFront(real(page(0))), true);
  }
  await elsewhere();
  seen.answer = 1;
  app.apps.openWeb(profile);
  await tick();
  assert.equal(seen.questions, before + 5);
  assert.equal(page(0).url, profile);
});

test('from this Mac, the page with unsaved text shows while Home asks', async (t) => {
  const { app, front, page, press } = await openWindow(
    t,
    at('/personal/settings')
  );
  let answer = 0;
  const before: unknown[] = [];
  Object.defineProperty(seen, 'answer', {
    configurable: true,
    get() {
      before.push(front());
      return answer;
    },
  });
  t.after(() =>
    Object.defineProperty(seen, 'answer', { value: 1, writable: true })
  );
  page(0).unsaved = true;
  press('mac');
  await later(50);
  assert.equal(front(), 'this mac');
  app.apps.openWeb(HOME);
  await tick();
  assert.deepEqual(before, [page(0)]);
  // The person stays, on the page with the text.
  assert.equal(front(), page(0));
  assert.equal(page(0).unsaved, true);
  assert.equal(await app.inFront(real(page(0))), true);

  press('mac');
  await later(50);
  answer = 1;
  app.apps.openWeb(HOME);
  await tick();
  assert.deepEqual(before, [page(0), page(0)]);
  // Until Home has drawn, the screen of this Mac stays.
  assert.equal(front(), 'this mac');
  await page(0).draw();
  await tick();
  page(0).ipc.emit('page:shown');
  assert.equal(page(0).url, HOME);
  assert.equal(front(), page(0));
});

test('after quick changes the last click wins', async (t) => {
  const { app, marked, page, press } = await openWindow(
    t,
    at('/personal/settings')
  );
  press('drive');
  await tick();
  await page(1).draw();
  press('platform');
  press('mail');
  press('platform');
  press('drive');
  press('platform');
  await tick();
  await page(2).draw();
  assert.equal(await app.inFront(real(page(1))), true);
  await page(0).draw();
  assert.equal(page(0).url, HOME);
  assert.equal(await app.inFront(real(page(0))), true);
  assert.equal(marked().active, 'platform');
});

test('Home replaces a link that is still loading', async (t) => {
  const { page, press } = await openWindow(t);
  const go = { url: at('/personal/settings'), preventDefault() {} };
  page(0).emit('will-navigate', go);
  press('platform');
  await tick();
  assert.equal(page(0).url, HOME);
  // The link was stopped, or led to a download: the page is Home as before.
  page(0).emit('will-navigate', go);
  page(0).emit('did-stop-loading');
  press('platform');
  await tick();
  assert.equal(page(0).seenAtLoad.length, 2);
});

test('Home loads again when it is stuck', async (t) => {
  const { page, press } = await openWindow(t);
  const loads = () => page(0).seenAtLoad.length;
  page(0).loading = true;
  // It has only just begun, so a second click must not start it over.
  press('platform');
  await tick();
  assert.equal(loads(), 1);
  const now = Date.now;
  t.after(() => {
    Date.now = now;
  });
  Date.now = () => now() + 4_000;
  press('platform');
  await tick();
  assert.equal(loads(), 2);
  page(0).loading = false;
  press('platform');
  await tick();
  assert.equal(loads(), 2);
  // The page's process has ended.
  page(0).emit('render-process-gone');
  press('platform');
  await tick();
  assert.equal(loads(), 3);
  // Without a network, the page that says so is showing.
  page(0).emit('did-fail-load', {}, -106, '', HOME, true);
  await tick();
  press('platform');
  await tick();
  assert.equal(page(0).url, HOME);
});

test('Home opens at its start after it had to make room', async (t) => {
  const { page, press } = await openWindow(t, at('/personal/settings'));
  press('drive');
  await tick();
  await page(1).draw();
  assert.ok(fakeApp.used > 1e6);
  await later(1_100);
  assert.equal(page(0).destroyed, true);
  press('platform');
  await tick();
  assert.equal(page(2).url, HOME);
});
