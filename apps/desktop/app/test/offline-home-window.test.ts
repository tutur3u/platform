import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import type { AppWindow } from '../src/main/app-window.ts';
import type { OwnPages } from '../src/main/pages/own-pages.ts';
import { FakeCover } from './covers-help.ts';
import { app as electronApp, seen } from './fake-electron.ts';
import { aMac, temporary } from './this-mac-help.ts';
import { openWindow, sidebar, tick } from './window-help.ts';

const { openChosen } = await import('../src/main/chosen-place.ts');
const { isOn, set } = await import('../src/main/offline/gate.ts');
const { startOffline } = await import('../src/main/offline/start.ts');
const later = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Somebody with an account, at the Home that this Mac and accounts share. */
async function atHome(t: TestContext, place: 'account' | 'mac' = 'account') {
  const folder = temporary(t);
  const mac = await aMac(t, folder);
  const { store } = await mac.begin();
  store.db.close();
  writeFileSync(join(folder, 'place.json'), JSON.stringify({ place }));
  const { getPath } = electronApp;
  electronApp.getPath = (() => folder) as typeof getPath;
  t.after(() => {
    electronApp.getPath = getPath;
    sidebar.chosen = undefined;
    sidebar.home = undefined;
    sidebar.offline = undefined;
    sidebar.opened = undefined;
    set(false);
  });
  let appWindow: AppWindow | null = null;
  let menus = 0;
  const offline = startOffline(() => ({
    ...{ appWindow, lumen: null, notices: { changed() {} } },
    showMenu: () => (menus += 1),
    tellPages() {},
  }));
  sidebar.chosen = openChosen(folder);
  sidebar.home = { isOn: () => true, at() {} };
  sidebar.offline = offline;
  sidebar.opened = (app) => void (appWindow = app);
  const pages = new FakeCover('apps');
  const opened = await openWindow(
    ...([t, null, undefined, 'anna', mac] as const),
    ...([undefined, undefined, pages as unknown as OwnPages] as const)
  );
  const { app, press, stage } = opened;
  for (let n = 0; n < 100 && app.place?.() === null; n += 1) await tick();
  await later(50);
  press('platform');
  await later(50);
  const isHome = () =>
    pages.item === 'home' &&
    (stage().children.at(-1) as unknown) === (pages.view as unknown);
  assert.ok(isHome());
  pages.saved = 0;
  const toggle = async () => {
    offline.toggle();
    await later(100);
  };
  return { ...opened, isHome, menus: () => menus, pages, toggle };
}

test('Home shows this Mac while the mode is on, and then the account again', async (t) => {
  const { app, isHome, marked, pages, toggle } = await atHome(t);
  assert.equal(marked().here, false);
  await toggle();
  assert.equal(isOn(), true);
  // How it was arranged is saved before the place changes.
  assert.equal(pages.saved, 1);
  assert.ok(isHome());
  assert.equal(marked().here, true);
  // It is nobody's choice, so the account stays the chosen one.
  assert.equal(app.place?.(), 'account');
  await toggle();
  assert.equal(isOn(), false);
  assert.equal(pages.saved, 2);
  assert.ok(isHome());
  assert.equal(marked().here, false);
  assert.equal(app.place?.(), 'account');
});

test('Home of the account that can’t be saved keeps the mode off, and says so', async (t) => {
  const { isHome, marked, menus, pages, toggle } = await atHome(t);
  pages.saves = false;
  const before = menus();
  seen.boxes.length = 0;
  await toggle();
  assert.deepEqual([pages.saved, isOn()], [1, false]);
  assert.ok(isHome());
  assert.equal(marked().here, false);
  assert.equal(seen.boxes.length, 1);
  assert.match(seen.boxes[0]?.detail ?? '', /Home couldn’t be saved/);
  // The menu takes back the mark that the click made.
  assert.ok(menus() > before);
  pages.saves = true;
  await toggle();
  assert.equal(isOn(), true);
});

test('a task that is being typed on Home is added before the mode goes off', async (t) => {
  const { isHome, marked, menus, pages, toggle, web } = await atHome(t);
  await toggle();
  assert.equal(isOn(), true);
  const made = web().length;
  pages.saved = 0;
  pages.saves = false;
  const before = menus();
  await toggle();
  // It can't be saved. Home stays with it, and nothing connects.
  assert.equal(pages.saved, 1);
  assert.equal(isOn(), true);
  assert.ok(isHome());
  assert.equal(marked().here, true);
  assert.equal(web().length, made);
  // The menu shows the mark again that the click took away.
  assert.ok(menus() > before);
  let wasOn: boolean | null = null;
  pages.save = async () => {
    // It is asked while Home still belongs to this Mac.
    wasOn = isOn();
    return true;
  };
  await toggle();
  assert.equal(wasOn, true);
  assert.equal(isOn(), false);
});

test('with this Mac chosen, Home stays as it is, both ways', async (t) => {
  const { app, isHome, marked, pages, toggle } = await atHome(t, 'mac');
  const { length } = pages.places;
  // What is typed there stays there, so nothing has to be saved.
  pages.saves = false;
  for (const on of [true, false]) {
    await toggle();
    assert.equal(isOn(), on);
    assert.ok(isHome());
    assert.equal(marked().here, true);
    assert.equal(app.place?.(), 'mac');
  }
  assert.equal(pages.saved, 0);
  assert.equal(pages.places.length, length);
});

test('two clicks while something is being saved change it once', async (t) => {
  const { app, pages, toggle } = await atHome(t);
  await toggle();
  let end = (_isSaved: boolean) => {};
  let asked = 0;
  pages.save = () => {
    asked += 1;
    return new Promise((resolve) => (end = resolve));
  };
  await toggle();
  await toggle();
  assert.deepEqual([asked, isOn()], [1, true]);
  end(true);
  await later(100);
  assert.equal(isOn(), false);
  assert.equal(app.window.isDestroyed(), false);
});
