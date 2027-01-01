import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { BarFold } from '../src/main/bar-fold.ts';
import { firstLook } from '../src/shared/theme/look.ts';
import { openWindow, sidebar, tick } from './window-help.ts';

const { useLook } = await import('../src/main/theme/theme.ts');
/** A window whose sidebar remembers how wide it is in this file. */
const withFold = (t: test.TestContext, fold: BarFold) => {
  sidebar.fold = fold;
  t.after(() => {
    sidebar.fold = null;
  });
  return openWindow(t);
};

const aFile = (t: test.TestContext) => {
  const folder = mkdtempSync(join(tmpdir(), 'sidebar-'));
  t.after(() => rmSync(folder, { recursive: true }));
  return join(folder, 'sidebar.json');
};

test('hover is transient, resizing persists only at the end', async (t) => {
  const path = aFile(t);
  const fold = new BarFold(path);
  const { bar, marked } = await withFold(t, fold);
  bar.ipc.emit('bar:press', {}, 'auto');
  assert.equal(marked().folded, true);
  bar.ipc.emit('bar:peek', {}, 'true');
  assert.equal(marked().folded, true);
  bar.ipc.emit('bar:peek', {}, true);
  assert.equal(marked().folded, false);
  bar.ipc.emit('bar:resize', {}, 310, false);
  assert.equal(new BarFold(path).width, 256);
  bar.ipc.emit('bar:resize', {}, 310, true);
  bar.ipc.emit('bar:resize', {}, Number.NaN, true);
  bar.ipc.emit('bar:peek', {}, false);
  assert.equal(marked().folded, true);
  const again = new BarFold(path);
  assert.equal(again.automatic(1280), true);
  assert.equal(again.automatic(900), false);
  assert.equal(again.width, 310);
  again.resize(-12);
  assert.equal(again.width, 224);
  again.resize(1000);
  assert.equal(again.width, 420);
  again.turn(1280);
  assert.equal(again.automatic(1280), false);
  assert.equal(again.isFolded(1280), false);
});

test('at 480 the open overlay clears window buttons and preserves the preferred width', async (t) => {
  t.after(() => useLook(firstLook()));
  const fold = new BarFold(aFile(t));
  fold.resize(420);
  fold.choose(480, false);
  const { app, bar, stage } = await withFold(t, fold);
  const resize = (width: number) => {
    app.window.getContentBounds = () => ({ x: 0, y: 0, width, height: 480 });
    app.window.emit('resize');
    return bar.last.get('bar:state')?.[0] as {
      width: number;
      maxWidth: number;
    };
  };
  const bounds = () =>
    stage().children.find(
      (view) => (view as { webContents?: unknown }).webContents === bar
    )?.bounds;
  assert.equal(resize(480).width, 420);
  assert.equal(bounds()?.width, 420);
  useLook({ ...firstLook(), textSize: '130' });
  const narrow = resize(480);
  assert.equal(narrow.width, 326);
  assert.equal(narrow.maxWidth, 326);
  assert.equal(bounds()?.width, 424);
  assert.equal(resize(1280).width, 420);
  assert.equal(bounds()?.width, 546);
  assert.equal(fold.width, 420);
});

for (const width of [480, 1280]) {
  test(`This Mac finishes drawing below the overlay at ${width}`, async (t) => {
    const fold = new BarFold(null);
    fold.choose(width, false);
    fold.resize(420);
    const { app, bar, choose, stage, marked, page } = await withFold(t, fold);
    app.window.getContentBounds = () => ({ x: 0, y: 0, width, height: 480 });
    app.window.emit('resize');
    assert.equal(marked().here, false);
    choose('Only on this Mac');
    await tick();
    await tick();
    assert.equal(marked().here, true);
    assert.equal(page(0).visible, false);
    const children = stage().children;
    const rail = children.find(
      (child) => (child as { webContents?: unknown }).webContents === bar
    );
    const desk = children.find((child) => child.children.length > 0);
    assert.ok(rail && desk);
    assert.equal(rail.bounds.width, 420);
    assert.equal(desk.bounds.x, width === 480 ? 72 : 420);
    assert.equal(children.at(-1), width === 480 ? rail : desk);
    if (width === 480) assert.equal(children.at(-2), desk);
  });
}

test('drag folding previews, reverses and restores the chosen width', async (t) => {
  const path = aFile(t);
  const fold = new BarFold(path);
  fold.resize(310);
  const { app, bar, marked } = await withFold(t, fold);
  const move = (width: number, end = false) =>
    bar.ipc.emit('bar:resize', {}, width, end);
  for (const [width, folded] of [
    [200, false],
    [199, true],
    [205, true],
    [215, true],
    [216, false],
    [195, true],
  ] as const) {
    move(width);
    assert.equal(marked().folded, folded);
    assert.equal(new BarFold(path).isFolded(1280), false);
  }
  bar.ipc.emit('bar:cancel-resize', {});
  assert.equal(marked().folded, false);
  move(170);
  app.window.emit('blur');
  assert.equal(marked().folded, false);
  move(198);
  move(209, true);
  assert.equal(new BarFold(path).isFolded(1280), true);
  bar.ipc.emit('bar:press', {}, 'fold');
  assert.equal(new BarFold(path).width, 310);
});

test('the web pane retains 360 usable pixels at the open sidebar limit', async (t) => {
  const fold = new BarFold(null);
  fold.choose(640, false);
  fold.resize(280);
  const { app, stage, page } = await withFold(t, fold);
  app.window.getContentBounds = () => ({ x: 0, y: 0, width: 640, height: 600 });
  app.window.emit('resize');
  const web = stage().children.find(
    (child) => (child as { webContents?: object }).webContents === page(0)
  );
  assert.equal(web?.bounds.width, 360);
});
