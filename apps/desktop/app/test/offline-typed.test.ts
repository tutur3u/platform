import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import type { AppWindow } from '../src/main/app-window.ts';
import { app as electronApp, seen } from './fake-electron.ts';
import { aMac, task, temporary } from './this-mac-help.ts';
import { openWindow, sidebar, tick } from './window-help.ts';

const { openChosen } = await import('../src/main/chosen-place.ts');
const { isOn, set } = await import('../src/main/offline/gate.ts');
const { startOffline } = await import('../src/main/offline/start.ts');

/** Somebody with an account, who starts and quits the app in one folder. */
async function anApp(t: TestContext, place: 'account' | 'mac' = 'account') {
  const folder = temporary(t);
  const mac = await aMac(t, folder);
  const { store } = await mac.begin();
  store.add('task', task(store.lists()[0]?.id ?? '', 'Rice'));
  store.db.close();
  writeFileSync(join(folder, 'place.json'), JSON.stringify({ place }));
  const { getPath } = electronApp;
  electronApp.getPath = (() => folder) as typeof getPath;
  t.after(() => {
    electronApp.getPath = getPath;
    sidebar.chosen = undefined;
    sidebar.offline = undefined;
    sidebar.opened = undefined;
    set(false);
  });
  let quit = () => {};
  const start = async (person: string | null, link: string | null = null) => {
    quit();
    set(false);
    let appWindow: AppWindow | null = null;
    const told: string[] = [];
    const offline = startOffline(() => ({
      ...{ appWindow, lumen: null },
      notices: { changed: () => told.push('notices') },
      showMenu: () => told.push('menu'),
      tellPages: () => told.push('pages'),
    }));
    sidebar.chosen = openChosen(folder);
    sidebar.offline = offline;
    // As the app has it: a link that starts the app may ask at once.
    sidebar.opened = (app) => void (appWindow = app);
    const opened = await openWindow(t, link, undefined, person, mac);
    const { app, thisMac, web } = opened;
    quit = () => {
      app.window.destroy();
      thisMac.close();
    };
    for (let turn = 0; turn < 100 && app.place?.() === null; turn += 1)
      await tick();
    await tick();
    const draw = async () => {
      const page = web().at(-1);
      assert.ok(page);
      await page.draw();
      await tick();
      return page;
    };
    /** Presses the switch, and waits until it is as asked. */
    const turn = async (wanted = !isOn()) => {
      offline.toggle();
      for (let n = 0; n < 100 && isOn() !== wanted; n += 1) await tick();
      for (let n = 0; n < 3; n += 1) await tick();
      assert.equal(isOn(), wanted);
    };
    const open = () => web().filter(({ destroyed }) => !destroyed).length;
    return { ...opened, draw, offline, open, told, turn };
  };
  const file = (name: string): unknown =>
    existsSync(join(folder, name))
      ? JSON.parse(readFileSync(join(folder, name), 'utf8'))
      : null;
  return { file, start };
}

for (const place of ['account', 'mac'] as const)
  test(`a half-typed task stays when the mode goes off, with the place ${place}`, async (t) => {
    const { start } = await anApp(t, place);
    const out = await start('anna');
    if (place === 'account') await out.draw();
    await out.turn(true);
    out.press('platform');
    await tick();
    assert.equal(out.front(), 'this mac');
    const planner = out.own().find(({ url }) => url.endsWith('//this-mac/'));
    assert.ok(planner);
    // Somebody has begun to type a task on Home of this Mac.
    planner.unsaved = true;
    const { length } = planner.history;
    const { questions } = seen;
    await out.turn(false);
    if (out.web().length > 0) await out.draw();
    const isAsTyped = () => {
      assert.equal(planner.destroyed, false);
      assert.equal(planner.history.length, length);
      assert.equal(planner.unsaved, true);
      assert.equal(seen.questions, questions);
    };
    isAsTyped();
    // With the account chosen its Home comes, and the text waits behind it.
    assert.equal(out.front() === 'this mac', place === 'mac');
    out.choose('Only on this Mac');
    for (let n = 0; n < 5; n += 1) await tick();
    assert.equal(out.front(), 'this mac');
    isAsTyped();
  });
