import assert from 'node:assert/strict';
import test from 'node:test';
import { AppsRefused, createAppsCalls } from '../src/main/apps/calls.ts';
import type { AppWindow } from '../src/main/app-window.ts';
import { withBoth } from './covers-help.ts';
import { app as electronApp } from './fake-electron.ts';
import { temporary } from './this-mac-help.ts';
import { somePins } from './window-apps-help.ts';
import { sidebar, tick } from './window-help.ts';

const { isOn, set } = await import('../src/main/offline/gate.ts');
const { startOffline } = await import('../src/main/offline/start.ts');

test('Tasks stays open in Offline mode, and its way to the website is closed', async (t) => {
  const folder = temporary(t);
  const { getPath } = electronApp;
  electronApp.getPath = (() => folder) as typeof getPath;
  let appWindow: AppWindow | null = null;
  const offline = startOffline(() => ({
    ...{ appWindow, lumen: null },
    notices: { changed() {} },
    ...{ showMenu() {}, tellPages() {} },
  }));
  sidebar.offline = offline;
  sidebar.opened = (app) => void (appWindow = app);
  t.after(() => {
    electronApp.getPath = getPath;
    sidebar.offline = undefined;
    sidebar.opened = undefined;
    set(false);
  });
  const { app, marked, pages, press, top, web } = await withBoth(t);
  const call = createAppsCalls(app.apps, somePins());
  const turn = async (wanted: boolean) => {
    offline.toggle();
    for (let n = 0; n < 100 && isOn() !== wanted; n += 1) await tick();
    for (let n = 0; n < 3; n += 1) await tick();
    assert.equal(isOn(), wanted);
  };
  const open = () => web().filter(({ destroyed }) => !destroyed).length;

  await turn(true);
  press('tasks');
  await tick();
  assert.equal(pages.places.at(-1), '/tasks');
  assert.equal(top(), pages.view);
  assert.deepEqual([marked().active, marked().here], ['tasks', true]);
  const before = web().length;
  assert.throws(() => call('onlineTasks', {}), AppsRefused);
  await tick();
  assert.deepEqual([web().length, open()], [before, 0]);
  assert.equal(top(), pages.view);

  await turn(false);
  call('onlineTasks', {});
  await tick();
  assert.match(web().at(-1)?.url ?? '', /\/tasks/);
  assert.ok(open() > 0);
});
