import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { BarFold } from '../src/main/bar-fold.ts';
import { SideLists } from '../src/main/side/lists.ts';
import type { SideList } from '../src/shared/side/list.ts';
import {
  type FakeContents,
  own,
  seen,
  session,
  signIn,
} from './fake-electron.ts';
import { at, openWindow, sidebar, tick } from './window-help.ts';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});
const { createOwnPages } = await import('../src/main/pages/own-pages.ts');
const { PAGES_ORIGIN } = await import('../src/main/pages/files.ts');
const { setLocked } = await import('../src/main/lock/state.ts');

const TITLE = 'Private <img src=x>';
const LIST: SideList = {
  app: 'notes',
  name: 'Notes',
  create: { id: 'new', text: 'New note' },
  groups: [{ id: 'all', rows: [{ id: 'one', text: TITLE, menu: 'note' }] }],
  menus: { note: [{ id: 'archive', text: 'Archive' }] },
};
type State = {
  app: string | null;
  number: number;
  list: SideList | null;
  isComing: boolean;
  isShown: boolean;
};

const frameOf = (page: FakeContents) => ({ senderFrame: page.mainFrame });

/** The window with the app's own pages, and Notes in front. */
async function withNotes(
  t: TestContext,
  person: string | null = null,
  start?: string
) {
  t.after(() => setLocked(false));
  const other = session.fromPartition;
  session.fromPartition = (name: string) =>
    name.startsWith('persist:tuturuuu-pages') ? own : other(name);
  t.after(() => {
    session.fromPartition = other;
  });
  const pages = createOwnPages({
    side: new SideLists(),
    apps: ['notes', 'contacts', 'lms', 'chat'],
    colour: '#ffffff',
    calls: async () => ({ ok: true, value: null }),
    openLink: () => assert.fail('no link'),
    leaves: () => false,
    closes: async () => false,
    changed: () => made?.app.coverChanged(),
  });
  t.after(() => pages.close());
  let made: Awaited<ReturnType<typeof openWindow>> | null = null;
  made = await openWindow(
    ...([t, start, undefined, person, undefined] as const),
    ...([null, undefined, pages] as const)
  );
  const { app, bar } = made;
  const first = { active: made.marked().active, place: pages.place };
  const open = async (place: 'notes' | 'contacts' | 'lms') => {
    pages.go(`/${place}`);
    // With an account the sidebar opens the website, and the page "Apps" this one.
    if (person) app.apps.showHere(place);
    else app.openApp(place);
    await tick();
    await tick();
  };
  await open('notes');
  const page = seen.contents.find(
    (one) => (one as unknown) === pages.view?.webContents
  );
  assert.ok(page);
  const arrive = (place: string) => {
    const url = `${PAGES_ORIGIN}/#${place}`;
    page.mainFrame.url = url;
    page.emit('did-navigate-in-page', {}, url, true);
  };
  arrive('/notes');
  const frame = frameOf(page);
  const show = (list: unknown, from: object = frame) =>
    page.ipc.emit('pages:side', from, 'show', list);
  const state = () => bar.last.get('side:state')?.[0] as State;
  const heard = () => page.last.get('pages:side')?.[0];
  const press = (event: object, number = state().number) =>
    bar.ipc.emit('side:event', {}, number, event);
  return {
    ...made,
    arrive,
    first,
    heard,
    open,
    page,
    pages,
    press,
    show,
    state,
  };
}
test('a start on an old address of Lumen lands in Mira, never on an empty page', async (t) => {
  for (const person of [null, 'anna'])
    for (const path of ['/lumen', '/vi/lumen', '/research', '/desktop/lab'])
      await t.test(`${path} ${person}`, async (t) => {
        const { first } = await withNotes(t, person, at(path));
        assert.deepEqual(first, { active: 'lumen', place: '/chat' });
      });
});

/** Longer than the pause between two lists. */
const PAUSE = 130;

test('the list of the page in front stands in the sidebar', async (t) => {
  const { heard, press, show, state } = await withNotes(t);
  assert.equal(state().isShown, true);
  assert.equal(state().list, null);
  assert.equal(state().isComing, true);
  // The page may have been there before the sidebar was ready.
  assert.equal(heard(), null);
  show(LIST);
  assert.equal(state().list?.groups[0]?.rows[0]?.text, TITLE);
  press({ is: 'open', id: 'one' });
  assert.deepEqual(heard(), { is: 'open', id: 'one' });
  press({ is: 'open', id: 'two' });
  press({ is: 'do', action: 'delete' });
  assert.deepEqual(heard(), { is: 'open', id: 'one' });
});

test('"Back" brings the usual sidebar, and the app stays open', async (t) => {
  const { bar, marked, pages, press, show, state } = await withNotes(t);
  show(LIST);
  bar.ipc.emit('bar:press', {}, 'back');
  assert.equal(state().isShown, false);
  assert.equal(state().list, null);
  assert.equal(marked().active, 'notes');
  assert.equal(pages.item, 'notes');
  // Nobody sees the list now, so nothing in it can be pressed.
  const sent = bar.last.get('side:state');
  press({ is: 'open', id: 'one' });
  assert.equal(bar.last.get('side:state'), sent);
  bar.ipc.emit('bar:open', {}, 'notes');
  assert.equal(state().isShown, true);
  assert.ok(state().list);
});

test('a late list of another app never stands under the next one', async (t) => {
  const { arrive, open, press, show, state } = await withNotes(t);
  show(LIST);
  const { number } = state();
  // LMS keeps its own list.
  await open('lms');
  arrive('/lms');
  assert.equal(state().isShown, false);
  assert.equal(state().list, null);
  show(LIST);
  await sleep(PAUSE);
  assert.equal(state().list, null);
  // The control: back in Notes the same list counts, and the old press doesn't.
  await open('notes');
  arrive('/notes');
  show(LIST);
  assert.ok(state().list);
  assert.notEqual(state().number, number);
});

test('the list goes with the person, before the next page has drawn', async (t) => {
  const { bar, heard, open, page, pages, press, show, stage, state } =
    await withNotes(t, 'anna');
  show(LIST);
  const { list, number } = state();
  assert.ok(list);
  bar.ipc.emit('bar:open', {}, 'mail');
  await tick();
  // Its page can still be seen: the next one has nothing to show yet.
  const views: unknown[] = stage().children;
  assert.ok(views.includes(pages.view));
  assert.equal(state().isShown, false);
  assert.equal(state().list, null);
  page.last.delete('pages:side');
  press({ is: 'open', id: 'one' }, number);
  assert.equal(heard(), undefined);
  show(LIST);
  assert.equal(state().list, null);
  // The control: back before the other page has come, the list stands there again.
  await open('notes');
  assert.equal(heard(), null);
  show(LIST);
  await sleep(PAUSE);
  assert.ok(state().list);
});

test('an old number does nothing', async (t) => {
  const { heard, page, press, show, state } = await withNotes(t);
  show(LIST);
  const { number } = state();
  page.last.delete('pages:side');
  press({ is: 'open', id: 'one' }, number - 1);
  assert.equal(heard(), undefined);
  press({ is: 'open', id: 'one' }, number);
  assert.deepEqual(heard(), { is: 'open', id: 'one' });
});

test('at the lock every word goes, and comes back only from the page', async (t) => {
  const { bar, heard, page, press, show, state } = await withNotes(t);
  show(LIST);
  await sleep(PAUSE);
  // One of these waits for its turn when the app locks.
  show(LIST);
  show(LIST);
  setLocked(true);
  const words = () => JSON.stringify([...bar.last.values()]);
  assert.doesNotMatch(words(), /Private/);
  show(LIST);
  await sleep(PAUSE);
  assert.doesNotMatch(words(), /Private/);
  page.last.delete('pages:side');
  press({ is: 'open', id: 'one' });
  assert.equal(heard(), undefined);
  setLocked(false);
  assert.equal(state().list, null);
  assert.equal(heard(), null);
  show(LIST);
  assert.match(words(), /Private/);
});

test('while a sign-in changes, no page is asked or heard', async (t) => {
  const { heard, page, show, state } = await withNotes(t);
  show(LIST);
  assert.ok(state().list);
  page.last.delete('pages:side');
  // After the pause between two lists, so the next one would count at once.
  await sleep(PAUSE);
  const settled = signIn('bert');
  assert.equal(state().list, null);
  show(LIST);
  assert.equal(state().list, null);
  // An unlock asks for the list, but not before it is known whose it is.
  setLocked(true);
  setLocked(false);
  assert.equal(state().list, null);
  assert.equal(heard(), undefined);
  // After it has settled, the page is asked and counts again.
  await settled;
  assert.equal(heard(), null);
  show(LIST);
  assert.ok(state().list);
});

test('a page hands on only the keyboard that it holds', async (t) => {
  const { bar, page, pages, show } = await withNotes(t);
  show(LIST);
  const ask = () => {
    bar.last.delete('side:focus');
    page.ipc.emit('pages:side', frameOf(page), 'focus', 'search');
    return bar.last.get('side:focus')?.[0];
  };
  const { focused } = bar;
  // Settings, the search or another page holds it.
  assert.equal(ask(), undefined);
  page.isFocused = () => true;
  pages.setBehind(true);
  assert.equal(ask(), undefined);
  assert.equal(bar.focused, focused);
  pages.setBehind(false);
  assert.equal(ask(), 'search');
  assert.equal(bar.focused, focused + 1);
});

test('the list goes with the page that sent it', async (t) => {
  const { page, show, state } = await withNotes(t);
  show(LIST);
  assert.ok(state().list);
  page.emit('did-start-navigation', {
    isMainFrame: true,
    isSameDocument: false,
  });
  assert.equal(state().list, null);
});

test('only the main frame of the page is heard', async (t) => {
  const { show, state } = await withNotes(t);
  show(LIST, { senderFrame: { url: `${PAGES_ORIGIN}/#/notes` } });
  show(LIST, { senderFrame: null });
  assert.equal(state().list, null);
  show(LIST);
  assert.ok(state().list);
});

test('of many lists the newest arrives, and a wrong one changes nothing', async (t) => {
  const { bar, show, state } = await withNotes(t);
  const told = () => bar.told.filter((name) => name === 'side:state').length;
  const before = told();
  for (let count = 1; count <= 50; count += 1)
    show({ ...LIST, name: `Notes ${count}` });
  await sleep(PAUSE);
  assert.equal(state().list?.name, 'Notes 50');
  assert.equal(told() - before, 2);
  show({ ...LIST, name: '' });
  await sleep(PAUSE);
  assert.equal(state().list?.name, 'Notes 50');
  // Nothing to show counts at once.
  show(null);
  assert.equal(state().list, null);
  // Then no quiet lines wait for something that never comes.
  assert.equal(state().isComing, false);
});

test('a menu acts on the newest list, and closes with the lock', async (t) => {
  const { arrive, bar, heard, open, page, show, state } = await withNotes(t);
  show(LIST);
  const menu = () => {
    bar.ipc.emit('side:menu', {}, state().number, 'one', 40, 200);
    assert.ok(seen.menu);
    return seen.menu;
  };
  const isOff = { note: [{ id: 'archive', text: 'Archive', isOff: true }] };
  for (const [next, does] of [
    [LIST, true],
    [{ ...LIST, menus: isOff }, false],
    [{ ...LIST, groups: [] }, false],
  ] as const) {
    await sleep(PAUSE);
    show(LIST);
    page.last.delete('pages:side');
    const opened = menu();
    await sleep(PAUSE);
    show(next);
    opened.choose('Archive');
    const event = { is: 'menu', id: 'one', action: 'archive' };
    assert.deepEqual(heard(), does ? event : undefined);
  }
  await sleep(PAUSE);
  show(LIST);
  menu();
  setLocked(true);
  assert.equal(seen.menu, null);
  setLocked(false);
  await sleep(PAUSE);
  show(LIST);
  menu();
  await open('contacts');
  arrive('/contacts');
  assert.equal(seen.menu, null);
});

test('opening the Lumen pin again after Back restores the library in the shared sidebar', async (t) => {
  const { app, arrive, bar, marked, page, show, state } = await withNotes(t);
  app.openApp('lumen');
  await tick();
  arrive('/chat');
  // Chat is another document than Notes.
  page.arrive(`${PAGES_ORIGIN}/#/chat`);
  show({ ...LIST, app: 'chat', name: 'Lumen' });
  assert.equal(marked().active, 'lumen');
  assert.equal(state().isShown, true);
  bar.ipc.emit('bar:press', {}, 'back');
  assert.equal(state().isShown, false);
  app.openApp('lumen');
  await tick();
  assert.equal(state().isShown, true);
  assert.equal(state().list?.name, 'Lumen');
});

for (const width of [480, 1280]) {
  test(`search reveals the hover sidebar without saving at ${width}`, async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'bar-search-'));
    const path = join(dir, 'choice.json');
    t.after(() => {
      sidebar.fold = null;
      rmSync(dir, { recursive: true, force: true });
    });
    sidebar.fold = new BarFold(path);
    sidebar.fold.toggleHover(width);
    const { app, bar, page, pages, show, marked, stage } = await withNotes(t);
    app.window.getContentBounds = () => ({ x: 0, y: 0, width, height: 480 });
    app.window.emit('resize');
    show(LIST);
    page.isFocused = () => true;
    pages.setBehind(false);
    const bounds = () =>
      stage().children.find(
        (view) => (view as { webContents?: unknown }).webContents === page
      )?.bounds;
    const before = bounds();
    assert.ok(before);
    assert.equal(marked().folded, true);
    page.ipc.emit('pages:side', frameOf(page), 'focus', 'search');
    assert.equal(bar.last.get('side:focus')?.[0], 'search');
    assert.equal(marked().folded, false);
    assert.deepEqual(bounds(), before);
    bar.ipc.emit('bar:peek', {}, false);
    assert.equal(marked().folded, true);
    assert.equal(new BarFold(path).automatic(width), true);
  });
}
