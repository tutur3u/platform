import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import type { AppWindow } from '../src/main/app-window.ts';
import type { SettingsPages } from '../src/main/pages/settings-pages.ts';
import { app as electronApp, seen } from './fake-electron.ts';
import { aMac, temporary } from './this-mac-help.ts';
import { openWindow, sidebar, tick } from './window-help.ts';

const { openChosen } = await import('../src/main/chosen-place.ts');
const { isOn, set } = await import('../src/main/offline/gate.ts');
const { startOffline } = await import('../src/main/offline/start.ts');

test('Settings stays open while Offline mode comes and goes behind it', async (t) => {
  const folder = temporary(t);
  const mac = await aMac(t, folder);
  writeFileSync(join(folder, 'place.json'), '{"place":"account"}');
  const { getPath } = electronApp;
  electronApp.getPath = (() => folder) as typeof getPath;
  let appWindow: AppWindow | null = null;
  const offline = startOffline(() => ({
    ...{ appWindow, lumen: null },
    notices: { changed() {} },
    showMenu() {},
    tellPages() {},
  }));
  t.after(() => {
    electronApp.getPath = getPath;
    sidebar.chosen = undefined;
    sidebar.offline = undefined;
    sidebar.opened = undefined;
    set(false);
  });
  sidebar.chosen = openChosen(folder);
  sidebar.offline = offline;
  sidebar.opened = (app) => void (appWindow = app);
  let isOpen = false;
  const settings = {
    ...{ view: null, pending: null, isMine: () => false },
    get isOpen() {
      return isOpen;
    },
    open: () => void (isOpen = true),
    close: () => void (isOpen = false),
    ...{ back() {}, focus() {}, changed() {} },
  } as unknown as SettingsPages;
  const out = await openWindow(
    ...([t, null, undefined, 'anna', mac] as const),
    ...([undefined, undefined, undefined, undefined] as const),
    settings
  );
  for (let n = 0; n < 100 && out.app.place?.() === null; n += 1) await tick();
  await tick();
  await out.web().at(-1)?.draw();
  await tick();
  const turn = async (on: boolean) => {
    offline.turn(on);
    for (let n = 0; n < 100 && isOn() !== on; n += 1) await tick();
    for (let n = 0; n < 5; n += 1) await tick();
    assert.equal(isOn(), on);
  };
  isOpen = true;
  await turn(true);
  assert.equal(out.front(), 'this mac');
  assert.equal(isOpen, true);
  const boxes = seen.boxes.length;
  // It is on already, so nothing is asked or changed.
  await turn(true);
  assert.equal(seen.boxes.length, boxes);
  await turn(false);
  assert.equal(isOpen, true);
  // A click in the sidebar still closes it.
  out.press('calendar');
  await tick();
  assert.equal(isOpen, false);
});
