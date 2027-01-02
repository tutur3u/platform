import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Lumen } from '../src/main/covers.ts';
import type { OwnPages } from '../src/main/pages/own-pages.ts';
import type { SettingsPages } from '../src/main/pages/settings-pages.ts';
import {
  app as electron,
  type BaseWindow,
  FakeContents,
  ownOfSettings,
  seen,
  signIn,
  WebContentsView,
} from './fake-electron.ts';
import { BarFold } from '../src/main/bar-fold.ts';
import { at, openWindow, real, sidebar, tick } from './window-help.ts';

const { setLocked } = await import('../src/main/lock/state.ts');
const { createSettingsPages } =
  await import('../src/main/pages/settings-pages.ts');

/** Lumen or the app's own pages, as far as the window needs them here. */
class FakeCover {
  view: WebContentsView | null = null;
  state: Lumen['state'] = 'closed';
  error = null;
  busy = false;
  item: string | undefined;
  focused = 0;
  behind = false;
  places: string[] = [];
  older = 0;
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
  focus() {
    this.focused += 1;
  }
  setColour() {}
  settingsLeft = 0;
  leaveSettings() {
    this.settingsLeft += 1;
  }
  has = (app: string) => app === 'notes';
  go(place: string) {
    this.places.push(place);
  }
  back() {
    this.older += 1;
    return true;
  }
  setBehind(is: boolean) {
    this.behind = is;
  }
  changed() {}
}

async function withSettings(t: TestContext, person: string | null = 'anna') {
  t.after(() => setLocked(false));
  const lumen = new FakeCover();
  const pages = new FakeCover('apps');
  const opened: string[] = [];
  const changed = { run: () => {} };
  const settings: SettingsPages = createSettingsPages({
    calls: async () => ({ ok: true, value: null }),
    openLink() {},
    changed: () => changed.run(),
    opened: (place) => opened.push(place),
  });
  /** How often its page was told to ask again. */
  const told = { times: 0 };
  const { changed: tell } = settings;
  settings.changed = (reason) => {
    told.times += 1;
    tell(reason);
  };
  const out = await openWindow(
    t,
    person && at('/personal'),
    undefined,
    person,
    undefined,
    lumen as unknown as Lumen,
    undefined,
    pages as unknown as OwnPages,
    undefined,
    settings
  );
  changed.run = () => out.app.settingsChanged();
  t.after(() => settings.close());
  const window = out.app.window as unknown as BaseWindow;
  /** The page of Settings, if it is there, lies over all the rest. */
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
  const open = async (place = '/settings') => {
    settings.open(place);
    await tick();
    const page = shown();
    assert.ok(page);
    return page;
  };
  return { ...out, lumen, open, opened, pages, settings, shown, told, window };
}
const isAt = (page: FakeContents) => page.url.split('#')[1];

test('Settings opens over the whole window, with an account and without one', async (t) => {
  for (const person of ['anna', null]) {
    const { app, front, press, shown, web, window } = await withSettings(
      t,
      person
    );
    const [before, pages] = [front(), web().length];
    press('settings');
    // Nothing is there to see yet, but nothing behind it counts any more.
    assert.equal(shown(), undefined);
    await tick();
    const page = shown();
    assert.ok(page);
    assert.equal(isAt(page), '/settings');
    assert.ok(page.focused > 0);
    const over = window.stage.children[1];
    const whole = { x: 0, y: 0, width: 1280, height: 860 };
    assert.deepEqual(over?.bounds, whole);
    // What was there stays there.
    assert.equal(front(), before);
    assert.equal(web().length, pages);
    app.window.destroy();
  }
});

test('Settings opens the current app page without replacing the app', async (t) => {
  for (const [item, section] of [
    ['tasks', 'tasks'],
    ['calendar', 'calendar'],
    ['lumen', 'chat-display'],
  ] as const) {
    const { app, marked, pages, press, shown, settings } = await withSettings(
      t,
      null
    );
    // Tasks has a page of its own, which names the app in the bar.
    if (item === 'tasks')
      Object.assign(pages, { has: (one: string) => one === item, item });
    press(item);
    await tick();
    assert.equal(marked().active, item);
    press('settings');
    await tick();
    const page = shown();
    assert.ok(page);
    assert.equal(isAt(page), `/settings/${section}`);
    settings.close();
    assert.equal(marked().active, item);
    app.window.destroy();
  }
});

test('Settings closes the ones of Lumen, and closing it does not', async (t) => {
  const { lumen, open, settings } = await withSettings(t);
  assert.equal(lumen.settingsLeft, 0);
  await open();
  const { settingsLeft: left } = lumen;
  assert.ok(left > 0);
  settings.close();
  await tick();
  assert.equal(lumen.settingsLeft, left);
});

test('a page of Lumen’s own settings, chosen there, stays open', async (t) => {
  const { app, lumen, open, shown } = await withSettings(t);
  await open();
  const { settingsLeft: left } = lumen;
  app.openApp('lumen');
  lumen.go('settings');
  await tick();
  assert.equal(shown(), undefined);
  assert.deepEqual(lumen.places, ['settings']);
  assert.equal(lumen.settingsLeft, left);
});

test('Settings comes to the front once it is complete', async (t) => {
  const { settings, shown, window } = await withSettings(t);
  settings.open('/settings');
  const page = seen.contents.at(-1);
  assert.ok(page);
  page.busy = true;
  await tick();
  const isFirst = () =>
    (window.stage.children[0] as { webContents?: unknown }).webContents ===
    page;
  // Behind everything, where it can draw, and without the keyboard.
  assert.equal(isFirst(), true);
  assert.equal(page.focused, 0);
  page.ipc.emit('pages:drawn', {}, page.last.get('pages:draw')?.[0]);
  await tick();
  assert.equal(isFirst(), false);
  assert.equal(shown(), page);
  assert.ok(page.focused > 0);
});

test('the sidebar marks Settings where it has its button, and the app before it afterwards', async (t) => {
  for (const person of [null, 'anna']) {
    const { app, marked, press, settings } = await withSettings(t, person);
    const before = marked();
    assert.ok(before.active && before.active !== 'settings');
    const active = 'settings';
    press('settings');
    // The page is still loading.
    assert.equal(settings.view, null);
    assert.equal(marked().active, active);
    assert.equal(marked().saves, before.saves);
    await tick();
    assert.equal(marked().active, active);
    settings.close();
    assert.equal(marked().active, before.active);
    app.window.destroy();
  }
});

test('Settings goes to a page of its own, and tells which one is open', async (t) => {
  const { open, opened, settings } = await withSettings(t);
  const page = await open('/settings/whats-new');
  settings.open('/settings/about');
  assert.deepEqual(page.last.get('pages:go'), ['/settings/about']);
  settings.open('/notes');
  settings.open('/settings/../notes');
  assert.deepEqual(page.last.get('pages:go'), ['/settings/about']);
  const url = page.url.replace('whats-new', 'about');
  page.mainFrame.url = url;
  page.emit('did-navigate-in-page', {}, url, true);
  assert.deepEqual(opened, ['/settings/whats-new', '/settings/about']);
});

test('no key reaches what is behind it, and the keyboard comes back', async (t) => {
  const { app, bar, open, page, settings, shown } = await withSettings(t);
  const web = page(0);
  /** Electron says of every page that it is there. */
  const known = (contents: FakeContents) =>
    electron.emit('web-contents-created', {}, real(contents));
  known(web);
  known(bar);
  const isStopped = (contents: FakeContents) => {
    let stopped = false;
    const preventDefault = () => {
      stopped = true;
    };
    contents.emit(
      'before-input-event',
      { preventDefault },
      { type: 'keyDown', key: 'a' }
    );
    return stopped;
  };
  assert.equal(isStopped(web), false);
  const mine = await open();
  known(mine);
  assert.equal(isStopped(web), true);
  assert.equal(isStopped(bar), true);
  assert.equal(isStopped(mine), false);
  // A website takes the keyboard by itself.
  const { focused } = mine;
  web.emit('focus');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(mine.focused, focused + 1);
  const before = web.focused;
  settings.close();
  assert.equal(shown(), undefined);
  assert.equal(mine.destroyed, true);
  assert.equal(web.focused, before + 1);
  assert.equal(isStopped(web), false);
  assert.equal(app.window.isDestroyed(), false);
});

test('the pages behind it know, and hear when it has closed', async (t) => {
  const { app, open, pages, settings } = await withSettings(t);
  await open();
  assert.equal(pages.behind, true);
  assert.equal(app.lumenInFront(), false);
  settings.close();
  assert.equal(pages.behind, false);
});

test('Back and Reload stay inside Settings', async (t) => {
  const { app, front, open, page, press, pages } = await withSettings(t);
  press('apps');
  await tick();
  const mine = await open();
  mine.history.push(mine.url);
  const [older, told] = [pages.older, page(0).history.length];
  app.back();
  app.reload();
  app.forward();
  assert.equal(pages.older, older);
  assert.equal(page(0).history.length, told);
  assert.equal(front(), pages.view?.webContents);
});

test('an app of the bar closes Settings, and so does signing out', async (t) => {
  const { open, press, shown } = await withSettings(t);
  for (const app of ['lumen', 'apps', 'mail', 'mac']) {
    await open();
    press(app);
    await tick();
    assert.equal(shown(), undefined, app);
  }
  await open();
  await signIn(null);
  // The app looks twice before it believes it.
  await sleep(600);
  assert.equal(shown(), undefined);
});

test('a page of Settings that stops ends it, and a click opens another', async (t) => {
  const { open, pages, settings, shown } = await withSettings(t);
  const first = await open();
  const { cleared } = ownOfSettings;
  first.emit('render-process-gone');
  assert.equal(shown(), undefined);
  assert.equal(settings.isOpen, false);
  assert.equal(pages.behind, false);
  assert.equal(ownOfSettings.cleared, cleared + 1);
  assert.notEqual(await open(), first);
});

test('Settings that doesn’t load leaves everything as it was', async (t) => {
  const { pages, press, settings, shown } = await withSettings(t);
  t.mock.method(FakeContents.prototype, 'loadURL', async () => {
    throw new Error('not there');
  });
  press('settings');
  assert.equal(pages.behind, true);
  await tick();
  assert.equal(shown(), undefined);
  assert.equal(settings.isOpen, false);
  assert.equal(pages.behind, false);
});

test('a lock hides Settings with all the rest, and takes the keyboard', async (t) => {
  const { app, open, page, shown, window } = await withSettings(t);
  const mine = await open();
  const { focused } = mine;
  setLocked(true);
  assert.equal(window.stage.shown, false);
  assert.equal(shown(), mine);
  // A website behind both may not give it back to Settings.
  electron.emit('web-contents-created', {}, real(page(0)));
  page(0).emit('focus');
  await tick();
  app.settingsChanged();
  assert.equal(mine.focused, focused);
  // The keys on the page of the lock itself still work.
  const [lock] = seen.contents.filter(
    ({ destroyed, preferences }) =>
      !destroyed && preferences.partition === 'app-lock'
  );
  assert.ok(lock);
  electron.emit('web-contents-created', {}, real(lock));
  const event = { preventDefault: () => assert.fail('a key was stopped') };
  lock.emit('before-input-event', event, { type: 'keyDown', key: 'a' });
  setLocked(false);
  assert.equal(window.stage.shown, true);
  assert.ok(mine.focused > focused);
  assert.equal(shown(), mine);
});

test('Settings asks again after a lock, also one while it was loading', async (t) => {
  const { open, settings } = await withSettings(t);
  const told = (page: FakeContents) => page.last.has('pages:change');
  const mine = await open('/settings/privacy');
  assert.equal(told(mine), false);
  setLocked(true);
  assert.equal(told(mine), false);
  setLocked(false);
  assert.equal(told(mine), true);
  settings.close();
  // It opens, and somebody locks and unlocks before it is there.
  settings.open('/settings/privacy');
  setLocked(true);
  setLocked(false);
  assert.equal(told(await open('/settings/privacy')), true);
  settings.close();
  assert.equal(told(await open('/settings/privacy')), false);
});

test('Settings asks again once the app knows who is signed in', async (t) => {
  for (const person of ['anna', null]) {
    const { app, told } = await withSettings(t, person);
    // The window knew nothing at first, and Settings could be open by then.
    assert.ok(told.times > 0, `${person}`);
    const before = told.times;
    await signIn(person ? null : 'anna');
    // The app looks twice before it believes that nobody is.
    await sleep(600);
    assert.ok(told.times > before, `${person} is another one`);
    app.window.destroy();
  }
});

for (const loading of [false, true])
  for (const reason of ['account', 'lock'] as const)
    test(`Settings clears on ${reason} while ${loading ? 'drawing' : 'open'}`, async (t) => {
      const { settings, open } = await withSettings(t);
      if (loading) settings.open('/settings/privacy');
      const page = loading
        ? (settings.pending?.webContents as unknown as FakeContents)
        : await open('/settings/privacy');
      assert.ok(page);
      if (loading) {
        page.busy = true;
        await tick();
        assert.ok(settings.pending);
        assert.ok(page.last.has('pages:draw'));
      }
      page.told.length = 0;
      if (reason === 'lock') setLocked(true);
      else settings.changed('account');
      assert.deepEqual(page.last.get('pages:clear'), [
        reason === 'lock' ? undefined : 'account',
      ]);
      assert.deepEqual(
        page.told,
        loading || reason === 'lock'
          ? ['pages:clear']
          : ['pages:clear', 'pages:change']
      );
      if (loading) {
        page.busy = false;
        page.ipc.emit(
          'pages:drawn',
          { senderFrame: page.mainFrame },
          page.last.get('pages:draw')?.[0]
        );
        await tick();
        assert.ok(settings.view);
      }
      if (reason === 'lock') {
        assert.ok(!page.told.includes('pages:change'));
        setLocked(false);
      }
      assert.equal(
        page.told.filter((name) => name === 'pages:change').length,
        1
      );
    });

test('Settings drops the old account under lock and only refreshes after unlock', async (t) => {
  const { settings, open } = await withSettings(t);
  const page = await open('/settings/privacy');
  setLocked(true);
  page.told.length = 0;
  settings.changed('account');
  settings.changed();
  assert.deepEqual(page.told, ['pages:clear']);
  assert.deepEqual(page.last.get('pages:clear'), ['account']);
  setLocked(false);
  assert.deepEqual(page.told, ['pages:clear', 'pages:change']);
});

test('an unsettled identity blocks ordinary refresh and unlock until settlement, including renewal', async (t) => {
  const { settings, open } = await withSettings(t);
  const page = await open('/settings/account-security');
  for (const outcome of ['renewal', 'switch', 'signed out']) {
    page.told.length = 0;
    settings.changed('changing');
    assert.deepEqual(page.told, ['pages:clear'], outcome);
    settings.changed();
    setLocked(true);
    setLocked(false);
    assert.deepEqual(page.told, ['pages:clear', 'pages:clear'], outcome);
    settings.changed('account');
    assert.deepEqual(
      page.told,
      ['pages:clear', 'pages:clear', 'pages:clear', 'pages:change'],
      outcome
    );
  }
});

for (const width of [480, 1280]) {
  test(`profile Settings owns Back and focus over the expanded sidebar at ${width}`, async (t) => {
    const fold = new BarFold(null);
    fold.choose(width, false);
    fold.resize(420);
    const before = sidebar.fold;
    sidebar.fold = fold;
    t.after(() => {
      sidebar.fold = before;
    });
    const { app, bar, marked, pages, press, settings, shown, stage, window } =
      await withSettings(t);
    const bounds = { x: 0, y: 0, width, height: 740 };
    app.window.getContentBounds = () => bounds;
    app.window.emit('resize');
    press('apps');
    await tick();
    assert.equal(marked().folded, false);
    const rail = stage().children.find(
      (child) => child instanceof WebContentsView && child.webContents === bar
    );
    assert.ok(rail);
    assert.equal(rail.bounds.width, 420);
    bar.ipc.emit(
      'bar:profile',
      {},
      { x: 8, y: 680, width: 216, height: 32 },
      true
    );
    await tick();
    const menu = seen.contents.findLast(
      (item) => item.preferences.partition === 'app-profile'
    );
    assert.ok(menu);
    menu.emit('dom-ready');
    menu.ipc.emit(
      'profile:choose',
      { senderFrame: menu.mainFrame },
      'settings'
    );
    await tick();
    const mine = shown();
    assert.ok(mine);
    assert.equal(isAt(mine), '/settings');
    assert.ok(mine.focused > 0);
    assert.equal(pages.behind, true);
    assert.deepEqual(window.stage.children.at(-1)?.bounds, bounds);

    // Two distinct profile destinations in one Settings document.
    const root = mine.url.split('#')[0];
    mine.arrive(root + '#/settings/profile');
    mine.arrive(root + '#/settings/account-security');
    app.back();
    assert.equal(isAt(mine), '/settings/profile');
    assert.equal(pages.older, 0);
    assert.equal(shown(), mine);
    settings.changed('changing');
    assert.deepEqual(mine.last.get('pages:clear'), ['account']);
    setLocked(true);
    assert.equal(window.stage.shown, false);
    setLocked(false);
    settings.changed('account');
    assert.equal(shown(), mine);
    const focused = pages.focused;
    settings.close();
    assert.equal(pages.behind, false);
    assert.ok(pages.focused > focused);
    assert.equal(marked().folded, false);
    if (width === 480) assert.equal(stage().children.at(-1), rail);
    app.back();
    assert.equal(pages.older, 1);
  });
}

test('whoever presses Restart in Settings is not told to close Settings', async (t) => {
  const pages = new FakeCover('apps');
  const settings: SettingsPages = createSettingsPages({
    calls: async () => ({ ok: true, value: null }),
    openLink() {},
    changed() {},
    opened() {},
  });
  t.after(() => settings.close());
  const { app } = await openWindow(
    ...([t, null, undefined, null, undefined, null, undefined] as const),
    Object.assign(pages, { save: async () => true }) as unknown as OwnPages,
    undefined,
    settings
  );
  settings.open('/settings/updates');
  await tick();
  // By itself it does not take Settings away from anybody.
  assert.equal(app.canQuitForUpdate?.(), false);
  await app.quitForUpdate?.(() => true);
  assert.equal(app.window.isDestroyed(), false);
  assert.equal(app.canQuitForUpdate?.(true), true);
  const page = settings.view?.webContents as unknown as FakeContents;
  const asking = { senderFrame: page.mainFrame };
  // What is typed there is saved first, or nothing closes.
  for (const isSaved of [false, true]) {
    const going = app.quitForUpdate?.(() => true, undefined, true);
    await tick();
    const number = page.last.get('pages:save')?.[0];
    page.ipc.emit('pages:saved', asking, number, isSaved);
    await going;
    assert.equal(app.window.isDestroyed(), isSaved);
  }
});
