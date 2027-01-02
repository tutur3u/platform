import assert from 'node:assert/strict';
import test from 'node:test';
import { BarFold } from '../src/main/bar-fold.ts';
import { setLocked } from '../src/main/lock/state.ts';
import {
  HINT_LIMIT,
  hintPlace,
  hintRoom,
  hintText,
} from '../src/main/side/hint-place.ts';
import { withBoth } from './covers-help.ts';
import { type FakeContents, seen, type View } from './fake-electron.ts';
import { openWindow, sidebar, tick } from './window-help.ts';

const { HintView } = await import('../src/main/side/hint-view.ts');
const { macTitleRoom, pagesTitleRoom } =
  await import('../src/main/side/title-room.ts');

const part = (name: string) =>
  seen.contents.findLast(
    ({ preferences, destroyed }) => !destroyed && preferences.partition === name
  );
const viewOf = (stage: View, contents: FakeContents | undefined) =>
  stage.children.find(
    (child) =>
      contents !== undefined &&
      (child as { webContents?: unknown }).webContents === contents
  );
const folded = (t: test.TestContext) => {
  const fold = new BarFold(null);
  fold.choose(1280, true);
  sidebar.fold = fold;
  t.after(() => {
    sidebar.fold = null;
  });
};

test('a hint is one short line of text', () => {
  assert.equal(hintText(' Trang\nchủ\u202e '), 'Trang chủ');
  for (const bad of [null, undefined, 7, {}, ['Home'], ' \n'])
    assert.equal(hintText(bad), '');
  const long = hintText('ế'.repeat(5_000));
  assert.equal([...long].length, HINT_LIMIT);
  assert.ok(long.endsWith('…'));
});

test('a hint stands beside the sidebar and never leaves the window', () => {
  const size = { width: 90, height: 28 };
  const button = { x: 12, y: 100, width: 48, height: 40 };
  const at = { button, beside: 72 };
  const space = { width: 1280, height: 860 };
  assert.deepEqual(hintPlace(at, size, space), { x: 80, y: 106, ...size });
  // An open sidebar that leaves no room beside it: under the button, or over it.
  const wide = { button, beside: 420 };
  const narrow = { width: 480, height: 480 };
  assert.deepEqual(hintPlace(wide, size, narrow), { x: 12, y: 144, ...size });
  const last = { button: { ...button, y: 436 }, beside: 420 };
  assert.deepEqual(hintPlace(last, size, narrow), { x: 12, y: 404, ...size });
  for (const width of [200, 480, 620, 1280])
    for (const y of [-500, 0, 300, 5_000])
      for (const beside of [null, 72, 420]) {
        const room = { width, height: 480 };
        const there = { button: { ...button, y }, beside };
        const most = hintRoom(there, room);
        const box = hintPlace(there, { width: 9_000, height: 9_000 }, room);
        assert.ok(box.width <= most.width && box.height <= most.height);
        assert.ok(box.x >= 0 && box.x + box.width <= width);
        assert.ok(box.y >= 0 && box.y + box.height <= 480);
      }
});

test('the sidebar shows a hint over the page, and only the last one', async (t) => {
  t.after(() => setLocked(false));
  folded(t);
  const { app, bar, stage } = await openWindow(t);
  const at = { x: 12, y: 100, width: 48, height: 40 };
  const show = (text: unknown, place: unknown = at) =>
    bar.ipc.emit('bar:hint', {}, text, place, true);
  // Nothing is made before the first one, nor for what is none.
  show('Home', { x: 1, y: Number.NaN, width: 1, height: 1 });
  show({ text: 'Home' });
  assert.equal(part('app-bar-hint'), undefined);
  show('Home');
  const hint = part('app-bar-hint');
  assert.ok(hint);
  const isShown = () => viewOf(stage(), hint)?.shown === true;
  hint.emit('dom-ready');
  const turn = () => hint.last.get('hint:show')?.[0];
  const [first, text] = hint.last.get('hint:show') ?? [];
  assert.equal(text, 'Home');
  assert.equal(isShown(), false);
  show('Tasks');
  // The size of the last one, and sizes that are none.
  hint.ipc.emit('hint:size', {}, first, 60, 28);
  for (const bad of [0, -4, 1.5, Number.NaN, '60', null])
    hint.ipc.emit('hint:size', {}, turn(), bad, 28);
  assert.equal(isShown(), false);
  hint.ipc.emit('hint:size', {}, turn(), 60, 28);
  assert.equal(isShown(), true);
  assert.equal(stage().children.at(-1), viewOf(stage(), hint));
  assert.deepEqual(viewOf(stage(), hint)?.bounds, {
    ...{ x: 80, y: 106, width: 60, height: 28 },
  });
  assert.equal(hint.focused, 0);
  assert.equal(hint.preferences.sandbox, true);
  assert.equal(hint.preferences.focusOnNavigation, false);
  assert.deepEqual(hint.newWindow(), { action: 'deny' });

  const again = () => {
    show('Tasks');
    hint.ipc.emit('hint:size', {}, turn(), 60, 28);
    assert.equal(isShown(), true);
  };
  bar.ipc.emit('bar:hint', {}, null);
  assert.equal(isShown(), false);
  assert.ok(hint.told.includes('hint:clear'));
  for (const news of ['resize', 'blur']) {
    again();
    app.window.emit(news);
    assert.equal(isShown(), false, news);
  }
  again();
  const before = turn();
  setLocked(true);
  assert.equal(isShown(), false);
  show('Home');
  hint.ipc.emit('hint:size', {}, turn(), 60, 28);
  assert.equal(turn(), before);
  assert.equal(isShown(), false);
});

test('a hint for the pointer waits, and one that has gone does not come', async (t) => {
  folded(t);
  const { app, stage } = await openWindow(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const hint = new HintView(app.window, stage() as never);
  t.after(() => hint.close());
  const button = { x: 12, y: 100, width: 48, height: 40 };
  hint.show('Home', { button, beside: 72 }, false);
  t.mock.timers.tick(149);
  hint.hide();
  t.mock.timers.tick(1_000);
  assert.equal(part('app-bar-hint'), undefined);
  hint.show('Home', { button, beside: 72 }, false);
  t.mock.timers.tick(150);
  const view = part('app-bar-hint');
  assert.ok(view);
  view.emit('dom-ready');
  const turn = () => view.last.get('hint:show')?.[0];
  view.ipc.emit('hint:size', {}, turn(), 60, 28);
  hint.hide();
  for (let i = 0; i < 20; i++) {
    const old = turn();
    hint.show('Next ' + i, { button, beside: 72 }, false);
    assert.notEqual(turn(), old);
    view.ipc.emit('hint:size', {}, old, 60, 28);
    assert.equal(viewOf(stage(), view), undefined);
    view.ipc.emit('hint:size', {}, turn(), 60, 28);
    assert.equal(viewOf(stage(), view)?.shown, true);
    hint.hide();
  }
});

test('folded, the top bar of an own page has the button that opens the sidebar', async (t) => {
  t.after(() => setLocked(false));
  folded(t);
  const { app, bar, marked, page, pages, press, stage } = await withBoth(t);
  const isOutside = () => (marked() as { outside?: boolean }).outside;
  // Website controls start below a separate, draggable title row.
  const row = viewOf(stage(), part('app-bar-expand'));
  assert.equal(viewOf(stage(), page(0))?.bounds.y, 52);
  assert.equal(row?.bounds.x, 72);
  assert.equal(row?.bounds.height, 52);
  assert.equal(isOutside(), true);
  assert.equal(pagesTitleRoom(), '');
  press('apps');
  await tick();
  app.coverChanged();
  const expand = part('app-bar-expand');
  assert.ok(expand);
  const view = () => viewOf(stage(), expand);
  assert.deepEqual(view()?.bounds, { x: 80, y: 10, width: 32, height: 32 });
  assert.equal(view()?.shown, false);
  expand.emit('dom-ready');
  assert.equal(view()?.shown, true);
  assert.equal(
    expand.last.get('expand:state')?.[0],
    'Fold or open the sidebar'
  );
  assert.equal(isOutside(), true);
  assert.match(pagesTitleRoom(), /\[data-app-title\] \{ padding-left: 48px/);
  assert.match(macTitleRoom(), /\.top::before/);
  const above = () => {
    const { children } = stage();
    return children.indexOf(view() as View) - children.indexOf(pages.view!);
  };
  assert.equal(above(), 1);
  app.coverChanged();
  assert.equal(above(), 1);
  // It comes without the keyboard, and takes it only when that is asked for.
  assert.equal(expand.focused, 0);
  bar.ipc.emit('bar:outside', {});
  assert.equal(expand.focused, 1);
  const focused = bar.focused;
  expand.ipc.emit('expand:leave', {}, false);
  assert.equal(bar.focused, focused + 1);
  assert.deepEqual(bar.last.get('bar:focus'), ['library']);

  setLocked(true);
  expand.ipc.emit('expand:press', {}, true);
  assert.equal(marked().folded, true);
  setLocked(false);
  expand.ipc.emit('expand:press', {}, true);
  assert.equal(marked().folded, false);
  assert.equal(view(), undefined);
  assert.deepEqual(bar.last.get('bar:focus'), ['fold']);
  assert.equal(pagesTitleRoom(), '');

  bar.ipc.emit('bar:press', {}, 'fold');
  assert.ok(view());
  press('lumen');
  await tick();
  app.coverChanged();
  assert.equal(view()?.bounds.height, 52);
  assert.equal(isOutside(), true);
});

test('a folded website regains the whole page when its title view fails', async (t) => {
  folded(t);
  const { stage, page, marked } = await withBoth(t);
  const expand = part('app-bar-expand');
  assert.ok(expand);
  const web = viewOf(stage(), page(0));
  assert.ok(web);
  const { height, width } = web.bounds;
  assert.equal(web.radius, 0);
  assert.equal(web.bounds.x, 72);
  assert.deepEqual(viewOf(stage(), expand)?.bounds, {
    x: 72,
    y: 0,
    width,
    height: 52,
  });
  expand.emit('render-process-gone');
  assert.equal(viewOf(stage(), expand), undefined);
  assert.equal(marked().folded, true);
  assert.deepEqual(web.bounds, { x: 72, y: 0, width, height: height + 52 });
});

test('a lost expand button immediately returns to the sidebar', async (t) => {
  folded(t);
  const { app, bar, marked, press, stage } = await withBoth(t);
  press('apps');
  await tick();
  app.coverChanged();
  const expand = part('app-bar-expand');
  assert.ok(expand);
  expand.emit('dom-ready');
  const outside = () => (marked() as { outside?: boolean }).outside;
  assert.equal(outside(), true);
  expand.emit('render-process-gone');
  assert.equal(viewOf(stage(), expand), undefined);
  assert.equal(outside(), false);
  assert.equal(pagesTitleRoom(), '');
  app.coverChanged();
  assert.equal(part('app-bar-expand'), undefined);
  bar.ipc.emit('bar:press', {}, 'fold');
  assert.equal(marked().folded, false);
});

test('This Mac has the button in its top bar too', async (t) => {
  folded(t);
  const { choose, stage } = await openWindow(t);
  assert.equal(viewOf(stage(), part('app-bar-expand'))?.bounds.height, 52);
  choose('Only on this Mac');
  await tick();
  await tick();
  assert.ok(viewOf(stage(), part('app-bar-expand')));
  assert.match(macTitleRoom(), /\.top > strong/);
});

test('the menu of the libraries opens under its button', async (t) => {
  const { bar } = await openWindow(t);
  const at = { x: 60.4, y: 52, width: 120, height: 40 };
  bar.ipc.emit('bar:press', {}, 'library', at, false);
  assert.deepEqual(seen.menu?.at, { x: 60, y: 96 });
});
