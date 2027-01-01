import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { BarFold } from '../src/main/bar-fold.ts';
import { seen } from './fake-electron.ts';
import { openWindow, sidebar, tick } from './window-help.ts';

/** Longer than the sidebar waits for the page to say that somebody is back. */
const LATER = 250;

/** A sidebar that opens under the pointer, with its menu open beside it. */
async function open(t: test.TestContext) {
  sidebar.fold = new BarFold(null);
  t.after(() => {
    sidebar.fold = null;
  });
  const { app, bar, marked } = await openWindow(t);
  bar.ipc.emit('bar:press', {}, 'auto');
  bar.ipc.emit('bar:peek', {}, true);
  const isFolded = () => marked().folded;
  assert.equal(isFolded(), false);
  const click = async () => {
    bar.ipc.emit('bar:profile', {}, { x: 8, y: 700, width: 216, height: 32 });
    await tick();
    const menu = seen.contents.findLast(
      ({ preferences }) => preferences.partition === 'app-profile'
    );
    assert.ok(menu);
    menu.emit('dom-ready');
    return {
      left() {
        const state = menu.last.get('profile:state')?.[0];
        return (state as { left: number }).left;
      },
      close: () =>
        menu.ipc.emit('profile:close', { senderFrame: menu.mainFrame }),
    };
  };
  const peek = (inside: boolean) => bar.ipc.emit('bar:peek', {}, inside);
  return { app, click, isFolded, peek };
}

test('the sidebar stays open under the pointer for as long as its menu', async (t) => {
  const { click, isFolded, peek } = await open(t);
  const menu = await click();
  assert.equal(menu.left(), 264);
  // The way to the menu leads out of the sidebar.
  peek(false);
  assert.equal(isFolded(), false);
  menu.close();
  await sleep(LATER);
  assert.equal(isFolded(), true);
  // Without a menu, it folds at once as ever.
  peek(true);
  assert.equal(isFolded(), false);
  peek(false);
  assert.equal(isFolded(), true);
});

test('whoever is back in the sidebar after the menu keeps it open', async (t) => {
  const { click, isFolded, peek } = await open(t);
  const menu = await click();
  peek(false);
  menu.close();
  peek(true);
  await sleep(LATER);
  assert.equal(isFolded(), false);
  // The next menu is open before the wait for the last one is over.
  const second = await click();
  peek(false);
  second.close();
  const third = await click();
  await sleep(LATER);
  assert.equal(isFolded(), false);
  third.close();
  await sleep(LATER);
  assert.equal(isFolded(), true);
});

test('a window that closes with the menu open leaves nothing behind', async (t) => {
  const { app, click, peek } = await open(t);
  await click();
  peek(false);
  app.window.destroy();
  await sleep(LATER);
});
