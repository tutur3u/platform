import assert from 'node:assert/strict';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import type { Lumen } from '../src/main/covers.ts';
import type { OwnPages } from '../src/main/pages/own-pages.ts';
import { FirstStart } from '../src/main/this-mac/first-start.ts';
import {
  app as electron,
  type BaseWindow,
  type FakeContents,
  ownOfSearch,
  seen,
  WebContentsView,
} from './fake-electron.ts';
import { temporary } from './this-mac-help.ts';
import { at, openWindow, real, tick } from './window-help.ts';

const { setLocked, whileOpen } = await import('../src/main/lock/state.ts');
const { createSearchPages, createSettingsPages } =
  await import('../src/main/pages/settings-pages.ts');

const ENTRY = '00000000-0000-4000-8000-000000000001';

/** Lumen or the app's own pages, as far as the window needs them here. */
class FakeCover {
  view: WebContentsView | null = null;
  state: Lumen['state'] = 'closed';
  error = null;
  busy = false;
  item: string | undefined;
  behind = false;
  places: string[] = [];
  constructor(item?: string) {
    this.item = item;
  }
  async open() {
    this.state = 'open';
    this.view ??= new WebContentsView({
      webPreferences: { partition: this.item ?? 'lumen' },
    });
  }
  mayClose = async () => true;
  close = async () => {};
  focus() {}
  setColour() {}
  leaveSettings() {}
  has = (app: string) => app === 'notes';
  go(place: string) {
    this.places.push(place);
  }
  back = () => true;
  setBehind(is: boolean) {
    this.behind = is;
  }
  changed() {}
}

async function withSearch(
  t: TestContext,
  {
    person = 'anna' as string | null,
    firstStart = undefined as FirstStart | undefined,
  } = {}
) {
  t.after(() => setLocked(false));
  const lumen = new FakeCover();
  const pages = new FakeCover('apps');
  const changed = { run: () => {} };
  const host = {
    calls: async () => ({ ok: true, value: null }) as const,
    openLink() {},
    changed: () => changed.run(),
  };
  const settings = createSettingsPages({ ...host, opened() {} });
  const box = createSearchPages(host);
  const now = { isOn: true };
  const out = await openWindow(
    t,
    person && at('/personal'),
    undefined,
    person,
    undefined,
    lumen as unknown as Lumen,
    firstStart,
    pages as unknown as OwnPages,
    undefined,
    settings,
    { pages: box, isOn: () => now.isOn }
  );
  changed.run = () => out.app.settingsChanged();
  t.after(() => {
    settings.close();
    box.close();
  });
  const window = out.app.window as unknown as BaseWindow;
  /** The page that lies over all the rest, if one does. */
  const shown = () => {
    const { children } = window.stage;
    // One that is still drawing lies behind everything else.
    const rest = children.findIndex(
      (child) => !(child instanceof WebContentsView)
    );
    assert.ok(rest >= 0);
    const [over, ...more] = children.slice(rest + 1);
    assert.equal(more.length, 0);
    return (over as WebContentsView | undefined)?.webContents;
  };
  const place = () => shown()?.url.split('#')[1];
  /** Presses the key on this page. True if the page never hears of it. */
  const key = (contents: FakeContents, more: object = {}) => {
    let stopped = false;
    const event = {
      preventDefault() {
        stopped = true;
      },
    };
    const isMac = process.platform === 'darwin';
    contents.emit('before-input-event', event, {
      ...{ type: 'keyDown', key: 'k', meta: isMac, control: !isMac },
      ...{ alt: false, shift: false, isAutoRepeat: false },
      ...more,
    });
    return stopped;
  };
  /** Electron says of every page that it is there. */
  const known = (contents: FakeContents) => {
    electron.emit('web-contents-created', {}, real(contents));
    return contents;
  };
  const open = async () => {
    out.app.openSearch(false);
    await tick();
    const page = shown();
    assert.ok(page);
    assert.equal(place(), '/search');
    return known(page);
  };
  return {
    ...{ ...out, box, key, known, lumen, now, open, pages, place, settings },
    ...{ shown, window },
  };
}

test('the key opens the box over a website and closes it again', async (t) => {
  const { box, key, known, page, pages, place, shown, window } =
    await withSearch(t);
  const web = known(page(0));
  assert.equal(key(web), true);
  assert.equal(box.isOpen, true);
  assert.equal(pages.behind, true);
  await tick();
  assert.equal(place(), '/search');
  const whole = { x: 0, y: 0, width: 1280, height: 860 };
  assert.deepEqual(window.stage.children[1]?.bounds, whole);
  const mine = known(shown() as FakeContents);
  assert.ok(mine.focused > 0);
  // Held down, the key does nothing more, and reaches neither page nor menu.
  assert.equal(key(mine, { isAutoRepeat: true }), true);
  assert.equal(box.isOpen, true);
  const before = web.focused;
  assert.equal(key(mine), true);
  assert.equal(box.isOpen, false);
  assert.equal(shown(), undefined);
  assert.equal(mine.destroyed, true);
  assert.equal(pages.behind, false);
  assert.equal(web.focused, before + 1);
});

test('the box comes to the front once its own page is complete', async (t) => {
  const { app, box, marked, shown, window } = await withSearch(t);
  const before = marked().active;
  app.openSearch(false);
  const page = seen.contents.at(-1);
  assert.ok(page);
  page.busy = true;
  await tick();
  // Behind everything, where it can draw, and without the keyboard.
  const [first] = window.stage.children as { webContents?: unknown }[];
  assert.equal(first?.webContents, page);
  assert.equal(shown(), undefined);
  assert.equal(page.focused, 0);
  // It is asked for the box. Another name would never come, and the box late.
  const [number, name] = page.last.get('pages:draw') ?? [];
  assert.equal(name, 'search');
  page.ipc.emit('pages:drawn', {}, number);
  await tick();
  assert.equal(shown(), page);
  assert.ok(page.focused > 0);
  // The bar goes on marking the app behind it, not Settings.
  assert.equal(marked().active, before);
  assert.notEqual(before, 'settings');
  box.close();
  assert.equal(window.stage.children.length, 1);
});

test('only this key counts, and only while the search is switched on', async (t) => {
  const { app, box, key, known, now, page, window } = await withSearch(t);
  const web = known(page(0));
  for (const other of [
    ...[{ shift: true }, { alt: true }, { key: 'j' }, { type: 'keyUp' }],
    ...[
      { meta: false, control: false },
      { meta: true, control: true },
    ],
  ])
    assert.equal(key(web, other), false, JSON.stringify(other));
  // Somebody types in another window or another program.
  window.focused = false;
  assert.equal(key(web), false);
  window.focused = true;
  now.isOn = false;
  assert.equal(key(web), false);
  app.openSearch(false);
  assert.equal(box.isOpen, false);
  now.isOn = true;
  // With Caps Lock on.
  assert.equal(key(web, { key: 'K' }), true);
  assert.equal(box.isOpen, true);
});

test('Settings and the box are never open together', async (t) => {
  const { app, box, key, known, open, place, press, settings, shown } =
    await withSearch(t);
  const mine = await open();
  press('settings');
  assert.equal(box.isOpen, false);
  assert.equal(mine.destroyed, true);
  await tick();
  assert.equal(place(), '/settings');
  // The key does nothing in Settings.
  assert.equal(key(known(shown() as FakeContents)), false);
  app.openSearch(false);
  assert.equal(box.isOpen, false);
  assert.equal(settings.isOpen, true);
});

test('a lock takes the box and its page away, and nothing opens meanwhile', async (t) => {
  const { app, bar, box, key, known, open, shown } = await withSearch(t);
  known(bar);
  const mine = await open();
  const { cleared } = ownOfSearch;
  setLocked(true);
  assert.equal(shown(), undefined);
  assert.equal(mine.destroyed, true);
  assert.equal(box.isOpen, false);
  assert.equal(ownOfSearch.cleared, cleared + 1);
  app.openSearch(false);
  box.open('/search');
  key(bar);
  bar.ipc.emit('bar:press', {}, 'search');
  await tick();
  assert.equal(box.isOpen, false);
  setLocked(false);
  await tick();
  // It doesn't come back by itself.
  assert.equal(shown(), undefined);
  // Control: it opens again now.
  assert.notEqual(await open(), mine);
});

test('a box that was still loading at the lock never shows', async (t) => {
  const { app, box, shown } = await withSearch(t);
  app.openSearch(false);
  assert.equal(box.isOpen, true);
  setLocked(true);
  setLocked(false);
  await tick();
  assert.equal(box.isOpen, false);
  assert.equal(shown(), undefined);
});

test('no box opens over a question', async (t) => {
  const { app, box, key, known, page } = await withSearch(t);
  const web = known(page(0));
  let answer = () => {};
  const asked = whileOpen(
    () => new Promise<void>((resolve) => (answer = resolve)),
    undefined
  );
  app.openSearch(false);
  assert.equal(box.isOpen, false);
  // The key does nothing at all then: the page behind doesn't get it either.
  assert.equal(key(web), true);
  assert.equal(box.isOpen, false);
  answer();
  await asked;
  app.openSearch(false);
  assert.equal(box.isOpen, true);
});

test('in Lumen the key stays with Lumen, and the button opens the box', async (t) => {
  const { app, bar, box, key, known, lumen, press } = await withSearch(t);
  press('lumen');
  await tick();
  app.coverChanged();
  const page = known(lumen.view?.webContents as FakeContents);
  assert.equal(app.lumenInFront(), true);
  assert.equal(key(page), false);
  app.openSearch(true);
  assert.equal(box.isOpen, false);
  bar.ipc.emit('bar:press', {}, 'search');
  assert.equal(box.isOpen, true);
  // Once it is open, the key closes it here too.
  assert.equal(key(page), true);
  assert.equal(box.isOpen, false);
});

test('nothing opens while somebody still chooses how to start', async (t) => {
  const { app, box } = await withSearch(t, {
    person: null,
    firstStart: new FirstStart(join(temporary(t), 'started'), true),
  });
  app.openSearch(false);
  await tick();
  assert.equal(box.isOpen, false);
});

test('opening an entry leaves unsaved text on the website alone', async (t) => {
  const { app, box, open, page, pages, shown } = await withSearch(t);
  const web = page(0);
  web.unsaved = true;
  const { length } = web.history;
  await open();
  app.apps.showHere('notes', ENTRY);
  await tick();
  assert.deepEqual(pages.places, [`/notes/${ENTRY}`]);
  assert.equal(box.isOpen, false);
  assert.equal(shown(), undefined);
  assert.equal(web.unsaved, true);
  assert.equal(web.destroyed, false);
  assert.equal(web.history.length, length);
});
