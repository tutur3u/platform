import assert from 'node:assert/strict';
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { barPageUrl } from '../src/main/app-bar.ts';
import { PinFile } from '../src/main/apps/pin-file.ts';
import { BarFold, barWidth } from '../src/main/bar-fold.ts';
import { setLocked } from '../src/main/lock/state.ts';
import { stringsFor } from '../src/main/strings.ts';
import { firstLook } from '../src/shared/theme/look.ts';
import { withBoth } from './covers-help.ts';
import { seen, signIn, website } from './fake-electron.ts';
import { openWindow, sidebar, tick } from './window-help.ts';

const { LookFile } = await import('../src/main/theme/look-file.ts');
const { chosenRows, useLook } = await import('../src/main/theme/theme.ts');
const { createBarView } = await import('../src/main/bar-view.ts');
const { Sidebar } = await import('../src/main/sidebar.ts');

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

test('the sidebar folds to its icons, and the page gets the room', async (t) => {
  const path = aFile(t);
  const { app, bar, marked, page, stage } = await withFold(
    t,
    new BarFold(path)
  );
  const places = () => {
    const view = stage().children.find(
      (child) => (child as { webContents?: object }).webContents === page(0)
    );
    return [view?.bounds.x, view?.bounds.width];
  };
  assert.deepEqual(places(), [256, 1024]);
  assert.equal(marked().folded, false);
  bar.ipc.emit('bar:press', {}, 'fold');
  assert.deepEqual(places(), [120, 1160]);
  assert.equal(marked().folded, true);
  // No other name does anything.
  for (const name of ['Fold', 'settings', null, {}])
    bar.ipc.emit('bar:press', {}, name);
  assert.deepEqual(places(), [120, 1160]);
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), {
    wide: true,
    narrow: true,
  });

  // A narrow window has a choice of its own.
  bar.ipc.emit('bar:press', {}, 'fold');
  app.window.getContentBounds = () => ({ x: 0, y: 0, width: 900, height: 600 });
  app.window.emit('resize');
  assert.deepEqual(places(), [120, 780]);
  bar.ipc.emit('bar:press', {}, 'fold');
  assert.deepEqual(places(), [256, 644]);
});

test('the choice to fold comes back, and a damaged file does no harm', (t) => {
  const path = aFile(t);
  const first = new BarFold(path);
  assert.deepEqual([first.isFolded(1280), first.isFolded(900)], [false, true]);
  first.turn(1280);
  first.turn(900);
  const again = new BarFold(path);
  assert.deepEqual([again.isFolded(1280), again.isFolded(900)], [true, false]);
  for (const bad of ['', '[]', 'null', '{"wide":"yes","narrow":3}']) {
    writeFileSync(path, bad);
    const next = new BarFold(path);
    assert.deepEqual([next.isFolded(1280), next.isFolded(900)], [false, true]);
  }
  // Writing into a file keeps the mode that it was made with.
  assert.equal(statSync(path).mode & 0o777, 0o600);
  // It grows with the text, so its names keep their room.
  assert.deepEqual([barWidth(false), barWidth(true)], [256, 120]);
  assert.deepEqual([barWidth(false, 150), barWidth(true, 150)], [384, 120]);
});

test('an app opens in the library that the sidebar names', async (t) => {
  const { app, choose, front, marked, page, press, web } = await openWindow(t);
  choose('Only on this Mac');
  await tick();
  for (const screen of ['tasks', 'calendar'] as const) {
    press(screen);
    await tick();
    assert.equal(front(), 'this mac');
    assert.equal(app.desk().screen, screen);
    assert.equal(marked().active, screen);
    assert.equal(marked().here, true);
  }
  // The website heard nothing of it.
  assert.equal(web().length, 1);
  assert.equal(page(0).history.length, 1);

  choose('Online');
  await tick();
  await page(0).draw();
  await tick();
  press('tasks');
  await tick();
  assert.match(web().at(-1)?.url ?? '', /\/tasks/);
  assert.equal(marked().here, false);
});

test('this Mac opens again as it was left', async (t) => {
  const { app, choose, page, press } = await openWindow(t);
  choose('Only on this Mac');
  await tick();
  press('calendar');
  await tick();
  choose('Online');
  await tick();
  await page(0).draw();
  await tick();
  choose('Only on this Mac');
  await tick();
  assert.equal(app.desk().screen, 'calendar');
});

test('the menu of the libraries closes with the lock', async (t) => {
  t.after(() => setLocked(false));
  const { bar, front, marked, page } = await openWindow(t);
  const open = () => bar.ipc.emit('bar:press', {}, 'library');
  open();
  const { menu } = seen;
  assert.deepEqual(
    menu?.items.map(({ label, checked }) => [label, checked]),
    [
      ['Online', true],
      ['Only on this Mac', false],
    ]
  );
  setLocked(true);
  assert.equal(seen.menu, null);
  // A click that was on its way, and a press on the covered sidebar.
  menu?.choose('Only on this Mac');
  open();
  bar.ipc.emit('bar:press', {}, 'fold');
  await tick();
  assert.equal(seen.menu, null);
  setLocked(false);
  assert.equal(front(), page(0));
  assert.deepEqual([marked().here, marked().folded], [false, false]);
});

test('without an account, the menu leads to the sign-in', async (t) => {
  const { bar, marked, web } = await openWindow(t, null, undefined, null);
  assert.deepEqual([marked().signedIn, marked().here], [false, true]);
  bar.ipc.emit('bar:press', {}, 'library');
  const { menu } = seen;
  assert.deepEqual(
    menu?.items.map(({ label, checked }) => [label, checked]),
    [
      ['Sign in', false],
      ['Only on this Mac', true],
    ]
  );
  menu?.choose('Only on this Mac');
  await tick();
  assert.equal(marked().here, true);
  // The website hears nothing before that click.
  assert.equal(web().length, 0);
  menu?.choose('Sign in');
  await tick();
  assert.equal(web().length, 1);
});

test('the sidebar draws as many rows of apps as the look says', async (t) => {
  t.after(() => useLook(firstLook()));
  const { bar } = await openWindow(t);
  const loads = () => bar.history.length;
  const before = loads();
  useLook({ ...firstLook(), appRows: 2 });
  await tick();
  // Two rows are what it had, so nothing is drawn again.
  assert.equal(loads(), before);
  useLook({ ...firstLook(), appRows: 'all' });
  await tick();
  assert.equal(loads(), before + 1);
});

test('the sidebar starts with the rows that the saved look says', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'rows-'));
  t.after(() => {
    useLook(firstLook());
    rmSync(folder, { recursive: true });
  });
  const path = join(folder, 'look.json');
  const pins = new PinFile(join(folder, 'bar.json'));
  for (const app of ['notes', 'chat', 'meet', 'mail', 'drive'] as const)
    pins.pin('in', app, true);
  // Home and "Apps" take two of the three places in each row.
  for (const [appRows, room] of [
    [1, 1],
    [2, 4],
    ['all', 7],
  ] as const) {
    new LookFile(path).change({ appRows });
    useLook(new LookFile(path).look);
    const { bar } = await openWindow(
      t,
      ...([undefined, undefined, undefined, undefined, null] as const),
      ...([undefined, null, pins] as const)
    );
    const page = decodeURIComponent(bar.url);
    assert.equal(page.match(/data-app="[a-z]+" class="in"/g)?.length, room);
  }
});

test('two rows are usual, also when a file says something else', (t) => {
  t.after(() => useLook(firstLook()));
  const chosen = (appRows: unknown) => {
    useLook({ ...firstLook(), appRows });
    return chosenRows();
  };
  for (const rows of [1, 2, 3, 'all'] as const)
    assert.equal(chosen(rows), rows);
  for (const bad of [undefined, null, 0, 4, '2', 'ALL', {}, []])
    assert.equal(chosen(bad), 2);
});

test('the row of the person is there as soon as somebody is signed in', async (t) => {
  const empty = { name: '', initials: '', badge: '' };
  const { marked } = await openWindow(t);
  const { name, ...rest } = marked().profile ?? {};
  // Nobody can be asked here, so other words soon stand in for the name.
  assert.ok(name === '' || name === 'Your account', name);
  assert.deepEqual({ name: '', ...rest }, empty);
  await signIn(null);
  // The app looks twice before it believes this.
  await new Promise((resolve) => setTimeout(resolve, 600));
  assert.equal(marked().profile, null);
  const out = await openWindow(t, null, undefined, null);
  assert.equal(out.marked().profile, null);
});

test('the row shows a name and a number, and says where it was pressed', () => {
  const pressed: unknown[] = [];
  const bar = createBarView({
    ...{ text: stringsFor('en'), locale: 'en' },
    ...{ hasLumen: false, hasPages: true },
    pins: () => undefined,
    ...{ rows: () => 2, hasSearch: () => false },
    open: () => {},
    press: () => {},
    profile: (at) => pressed.push(at),
    hover: () => {},
  });
  const contents = seen.contents.at(-1);
  assert.ok(contents);
  bar.update({
    ...{ active: null, signedIn: true, here: false, library: 'Anna' },
    ...{ saves: null, leaving: false },
  });
  const profile = () =>
    (contents.last.get('bar:state')?.[0] as { profile: unknown } | undefined)
      ?.profile;
  // It is for a page that sets it as text, so nothing is changed in it.
  const name = '<b>Linh</b> Trần';
  for (const [unread, badge] of [
    [null, ''],
    [0, ''],
    [-1, ''],
    [Number.NaN, ''],
    [1, '1'],
    [99, '99'],
    [100, '99+'],
  ] as const) {
    bar.setProfile({ name, unread, picture: '' });
    assert.deepEqual(profile(), { name, initials: '<T', badge });
  }
  // A picture may be large. It goes once, and again only to a new page.
  const sent: unknown[] = [];
  const { send } = contents;
  contents.send = (channel, ...rest) => {
    if (channel === 'bar:picture') sent.push(...rest);
    send.call(contents, channel, ...rest);
  };
  const picture = 'data:image/png;base64,AAAA';
  for (const unread of [1, 2, 3]) bar.setProfile({ name, unread, picture });
  assert.deepEqual(sent, [picture]);
  contents.emit('dom-ready');
  assert.deepEqual(sent, [picture, picture]);
  bar.setProfile(null);
  assert.equal(profile(), null);
  assert.equal(sent.at(-1), '');

  const at = { x: 8, y: 700, width: 216, height: 32 };
  contents.ipc.emit('bar:profile', {}, { ...at, more: 'ignored' });
  for (const bad of [
    ...[null, undefined, 'x', 3, [], {}],
    { ...at, x: '8' },
    { ...at, y: Number.NaN },
    { ...at, width: Number.POSITIVE_INFINITY },
    { x: 1, y: 2, width: 3 },
  ])
    contents.ipc.emit('bar:profile', {}, bad);
  assert.deepEqual(pressed, [at]);
  bar.close();
});

test('the search has its button while it is there, and only then opens', async (t) => {
  const { app, stage, text } = await openWindow(t);
  let isOn = false;
  let opened = 0;
  const nothing = () => {};
  const made = new Sidebar({
    window: app.window,
    stage: stage() as unknown as Electron.View,
    ...{ text, locale: 'en', hasLumen: false, hasPages: true },
    ...{ fold: undefined, libraries: null, openOwn: null },
    ...{ pins: () => undefined, side: undefined },
    ...{ choosing: nothing, moved: nothing, openPage: nothing, open: nothing },
    ...{ hover: nothing, focus: nothing, choose: nothing, setMode: nothing },
    search: { isOn: () => isOn, open: () => void (opened += 1) },
  });
  const bar = seen.contents.findLast(
    ({ preferences }) => preferences.partition === 'app-bar'
  );
  assert.ok(bar);
  const hasButton = () =>
    decodeURIComponent(bar.url).includes('data-press="search"');
  const press = () => bar.ipc.emit('bar:press', {}, 'search');
  const update = async () => {
    made.update({
      ...{ active: null, signedIn: true, here: false, saves: null },
      ...{ leaving: false, open: { workspace: null, page: undefined } },
    });
    await tick();
  };
  await update();
  press();
  assert.deepEqual([hasButton(), opened], [false, 0]);

  // Somebody turns it on while the window is open.
  isOn = true;
  await update();
  press();
  assert.deepEqual([hasButton(), opened], [true, 1]);
  setLocked(true);
  press();
  setLocked(false);
  assert.equal(opened, 1);

  isOn = false;
  press();
  await update();
  assert.deepEqual([hasButton(), opened], [false, 1]);
  made.close();
});

test('the row opens its menu, and signing out goes to the website', async (t) => {
  const { bar, page, stage } = await openWindow(t);
  const at = { x: 8, y: 700, width: 216, height: 32 };
  const isMenu = ({ preferences }: { preferences: Record<string, unknown> }) =>
    preferences.partition === 'app-profile';
  bar.ipc.emit('bar:profile', {}, at);
  await tick();
  const menu = seen.contents.find(isMenu);
  assert.ok(menu);
  menu.emit('dom-ready');
  const isOpen = () =>
    stage().children.some(
      (child) => (child as { webContents?: object }).webContents === menu
    );
  assert.equal(isOpen(), true);
  menu.ipc.emit('profile:choose', { senderFrame: menu.mainFrame }, 'signOut');
  await tick();
  assert.equal(isOpen(), false);
  assert.equal(page(0).url, 'https://tuturuuu.com/logout');

  bar.ipc.emit('bar:profile', {}, at);
  await tick();
  const second = seen.contents.filter(isMenu).at(-1);
  assert.ok(second && second !== menu);
  second.emit('dom-ready');
  await signIn(null);
  // The app looks twice before it believes that somebody has signed out.
  await sleep(600);
  assert.equal(second.destroyed, true);
  // Signed out, the row leads nowhere.
  const count = seen.contents.filter(isMenu).length;
  bar.ipc.emit('bar:profile', {}, at);
  assert.equal(seen.contents.filter(isMenu).length, count);
});

test('coming to the front with a click on the row leaves the keyboard in its menu', async (t) => {
  const { app, bar, page } = await openWindow(t);
  bar.ipc.emit('bar:profile', {}, { x: 8, y: 700, width: 216, height: 32 });
  await tick();
  const menu = seen.contents.findLast(
    ({ preferences }) => preferences.partition === 'app-profile'
  );
  assert.ok(menu);
  menu.emit('dom-ready');
  const before = page(0).focused;
  // The page behind would take the keyboard, and with that close the menu.
  app.window.emit('focus');
  assert.equal(page(0).focused, before);
  menu.ipc.emit('profile:close', { senderFrame: menu.mainFrame });
  const closed = page(0).focused;
  app.window.emit('focus');
  assert.equal(page(0).focused, closed + 1);
});

test('the menu of the person folds the sidebar and lists the libraries', async (t) => {
  const { bar, marked } = await openWindow(t);
  const say = async (word: string, top?: number) => {
    bar.ipc.emit('bar:profile', {}, { x: 8, y: 700, width: 216, height: 32 });
    await tick();
    const menu = seen.contents.findLast(
      ({ preferences }) => preferences.partition === 'app-profile'
    );
    assert.ok(menu);
    menu.emit('dom-ready');
    const shown = menu.last.get('profile:state')?.[0];
    const from = { senderFrame: menu.mainFrame };
    menu.ipc.emit('profile:choose', from, word, top);
    await tick();
    return shown as { library: string; isHere: boolean; checked: string[] };
  };
  // The one that is chosen already changes nothing.
  for (const [word, folded] of [
    ['sidebar-open', false],
    ['sidebar-folded', true],
    ['sidebar-folded', true],
    ['sidebar-open', false],
  ] as const) {
    const before = marked().folded ? 'sidebar-folded' : 'sidebar-open';
    assert.equal((await say(word)).checked[0], before);
    assert.equal(marked().folded, folded);
  }
  const before = seen.menu;
  const { library, isHere } = await say('workspace', 300);
  assert.deepEqual([library, isHere], [marked().library, false]);
  assert.notEqual(seen.menu, before);
  seen.menu?.choose('Only on this Mac');
  await tick();
  assert.equal(marked().here, true);
  assert.equal((await say('sidebar-open')).library, 'Only on this Mac');
});

test('signed in, Settings opens from both the menu and sidebar', async (t) => {
  const { app, stage, text } = await openWindow(t);
  const nothing = () => {};
  const at = { x: 8, y: 700, width: 216, height: 32 };
  for (const hasPages of [true, false]) {
    const opened: unknown[] = [];
    const made = new Sidebar({
      window: app.window,
      stage: stage() as unknown as Electron.View,
      ...{ text, locale: 'en', hasLumen: false, hasPages },
      ...{ fold: undefined, libraries: null, openOwn: null },
      ...{ pins: () => undefined, side: undefined },
      ...{ choosing: nothing, moved: nothing, openPage: nothing },
      ...{ hover: nothing, focus: nothing, choose: nothing, setMode: nothing },
      open: (item) => opened.push(item),
    });
    made.signInSettled({ person: 'anna', session: 'anna' });
    const last = (name: string) =>
      seen.contents.findLast(
        ({ preferences }) => preferences.partition === name
      );
    last('app-bar')?.ipc.emit('bar:profile', {}, at);
    await tick();
    const menu = last('app-profile');
    assert.ok(menu);
    menu.emit('dom-ready');
    const html = decodeURIComponent(menu.url);
    assert.equal(html.includes('data-choice="settings"'), hasPages);
    const from = { senderFrame: menu.mainFrame };
    menu.ipc.emit('profile:choose', from, 'settings');
    assert.deepEqual(opened, hasPages ? ['settings'] : []);
    made.close();
  }
  const page = decodeURIComponent(barPageUrl(text, 'en', false, true));
  assert.match(page, /data-signed-in=yes\] \.guest,/);
  assert.match(page, /data-app="settings"/);
  assert.doesNotMatch(page, /\[data-app=settings\][^{]*\{ display: none/);
});

test('the name is asked for only with the account chosen, or by hand', async (t) => {
  const { app, bar, choose, marked } = await openWindow(t);
  const part = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  const claims = { sub: 'anna', session_id: 'anna', exp: Date.now() };
  const access_token = `${part({})}.${part(claims)}.x`;
  website.cookies.value = `base64-${part({ access_token })}`;
  let asked = 0;
  const fetch = async () => {
    asked += 1;
    return new Response('{}');
  };
  Object.assign(website, { fetch });
  t.after(() => Reflect.deleteProperty(website, 'fetch'));
  const now = performance.now.bind(performance);
  let later = 0;
  t.mock.method(performance, 'now', () => now() + later);
  const comeBack = async () => {
    later += 60_000;
    app.window.emit('focus');
    await tick();
  };
  await comeBack();
  assert.equal(asked, 2);

  choose('Only on this Mac');
  await tick();
  assert.equal(marked().here, true);
  await comeBack();
  assert.equal(asked, 2);
  bar.ipc.emit('bar:profile', {}, { x: 8, y: 700, width: 216, height: 32 });
  await tick();
  assert.equal(asked, 4);
});

test('Notifications opens the page of the app from the menu, not the website', async (t) => {
  const { bar, pages, top, web } = await withBoth(t);
  const before = web().length;
  bar.ipc.emit('bar:profile', {}, { x: 8, y: 700, width: 216, height: 32 });
  await tick();
  const menu = seen.contents.findLast(
    ({ preferences }) => preferences.partition === 'app-profile'
  );
  assert.ok(menu);
  menu.emit('dom-ready');
  const from = { senderFrame: menu.mainFrame };
  menu.ipc.emit('profile:choose', from, 'notifications');
  await tick();
  assert.deepEqual(pages.places, ['/notifications']);
  assert.equal(top(), pages.view);
  assert.equal(web().length, before);
});

test('whoever opened the menu with the keyboard is back on its row after a key', async (t) => {
  const { bar } = await withBoth(t);
  /** Opens the menu and closes it: is the keyboard in the sidebar? */
  const backInBar = async (opened: unknown[], closed: unknown[]) => {
    const at = { x: 8, y: 700, width: 216, height: 32 };
    bar.ipc.emit('bar:profile', {}, at, ...opened);
    await tick();
    const menu = seen.contents.findLast(
      ({ preferences }) => preferences.partition === 'app-profile'
    );
    assert.ok(menu);
    menu.emit('dom-ready');
    const before = bar.focused;
    const from = { senderFrame: menu.mainFrame };
    menu.ipc.emit('profile:close', from, ...closed);
    return bar.focused > before;
  };
  assert.equal(await backInBar([true], [true]), true);
  // With the mouse, typing goes on where it was.
  assert.equal(await backInBar([true], []), false);
  assert.equal(await backInBar([false], [true]), false);
  // Only the exact word of the page counts.
  assert.equal(await backInBar(['yes'], [true]), false);
  assert.equal(await backInBar([true], [1]), false);
});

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
    assert.equal(desk.bounds.x, width === 480 ? 120 : 420);
    assert.equal(children.at(-1), width === 480 ? rail : desk);
    if (width === 480) assert.equal(children.at(-2), desk);
  });
}
