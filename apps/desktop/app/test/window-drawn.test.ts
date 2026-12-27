import assert from 'node:assert/strict';
import test from 'node:test';
import { BarFold } from '../src/main/bar-fold.ts';
import { withBoth } from './covers-help.ts';
import { seen, WebContentsView } from './fake-electron.ts';
import { sidebar, tick } from './window-help.ts';

test('the last page stays in front until the Apps page is complete', async (t) => {
  const { app, front, holds, lumen, marked, page, pages, press, stage, top } =
    await withBoth(t);
  pages.isDrawn = false;
  press('apps');
  await tick();
  app.coverChanged();
  // It is in the window, or it would never draw. The bar marks it at once.
  assert.equal(marked().active, 'apps');
  assert.equal(stage().children[0], pages.view);
  assert.ok(pages.view?.bounds.width);
  assert.equal(front(), page(0));
  assert.equal(page(0).visible, true);
  pages.isDrawn = true;
  app.coverChanged();
  assert.equal(top(), pages.view);
  assert.equal(page(0).visible, false);

  // The same between two pages of the app.
  press('lumen');
  await tick();
  app.coverChanged();
  assert.equal(top(), lumen.view);
  pages.isDrawn = false;
  press('apps');
  await tick();
  app.coverChanged();
  assert.equal(top(), lumen.view);
  // Somebody else is chosen before it has drawn.
  press('platform');
  await tick();
  page(0).ipc.emit('page:shown');
  assert.equal(front(), page(0));
  assert.equal(holds(pages), false);
  assert.equal(holds(lumen), false);
});

test('a native page finishing behind the profile menu waits for focus', async (t) => {
  const { app, bar, holds, pages, press, top } = await withBoth(t);
  pages.isDrawn = false;
  press('apps');
  await tick();
  app.coverChanged();
  bar.ipc.emit('bar:profile', {}, { x: 8, y: 700, width: 216, height: 32 });
  await tick();
  const menu = seen.contents.findLast(
    (item) => item.preferences.partition === 'app-profile'
  );
  assert.ok(menu);
  menu.emit('dom-ready');
  const overlay = top();
  assert.ok(overlay instanceof WebContentsView);
  assert.equal(overlay.webContents, menu);
  assert.ok(menu.focused > 0);
  const initial = pages.focused;
  pages.isDrawn = true;
  app.coverChanged();
  await tick();
  assert.equal(top(), overlay);
  assert.equal(pages.focused, initial);
  menu.ipc.emit('profile:close', { senderFrame: menu.mainFrame }, false);
  assert.notEqual(top(), overlay);
  assert.ok(holds(pages));
  assert.ok(pages.focused > initial);
});

for (const width of [480, 1280]) {
  test(`Apps replaces This Mac under an open profile at ${width}`, async (t) => {
    const fold = new BarFold(null);
    fold.choose(width, false);
    fold.resize(420);
    sidebar.fold = fold;
    t.after(() => {
      sidebar.fold = null;
    });
    const { app, bar, choose, pages, press, stage, top } = await withBoth(t);
    app.window.getContentBounds = () => ({ x: 0, y: 0, width, height: 480 });
    app.window.emit('resize');
    choose('Only on this Mac');
    await tick();
    await tick();
    const rail = stage().children.find(
      (child) => (child as { webContents?: unknown }).webContents === bar
    );
    const desk = stage().children.find((child) => child.children.length > 0);
    assert.ok(rail && desk);
    assert.equal(top(), width === 480 ? rail : desk);
    pages.isDrawn = false;
    press('apps');
    await tick();
    app.coverChanged();
    bar.ipc.emit('bar:profile', {}, { x: 8, y: 430, width: 216, height: 32 });
    await tick();
    const menu = seen.contents.findLast(
      (item) => item.preferences.partition === 'app-profile'
    );
    assert.ok(menu);
    menu.emit('dom-ready');
    const overlay = top();
    assert.ok(overlay instanceof WebContentsView);
    assert.equal(overlay.webContents, menu);
    const before = pages.focused;
    pages.isDrawn = true;
    app.coverChanged();
    await tick();
    assert.equal(top(), overlay);
    assert.equal(pages.focused, before);
    menu.ipc.emit('profile:close', { senderFrame: menu.mainFrame }, false);
    assert.ok(pages.focused > before);
    assert.equal(top(), width === 480 ? rail : pages.view);
    if (width === 480) assert.equal(stage().children.at(-2), pages.view);
  });
}
