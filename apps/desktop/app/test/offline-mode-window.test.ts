import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import type { AppWindow } from '../src/main/app-window.ts';
import { FakeDownload } from './download-help.ts';
import {
  app as electronApp,
  type FakeContents,
  seen,
  signIn,
  website,
} from './fake-electron.ts';
import { aMac, task, temporary } from './this-mac-help.ts';
import { at, openWindow, sidebar, tick } from './window-help.ts';

const { openChosen } = await import('../src/main/chosen-place.ts');
const { saveDownload } = await import('../src/main/downloads.ts');
const { setLocked, whileOpen } = await import('../src/main/lock/state.ts');
const { isOn, set } = await import('../src/main/offline/gate.ts');
const { begins, isUnderWay, mayBegin } =
  await import('../src/main/offline/under-way.ts');
const { startOffline } = await import('../src/main/offline/start.ts');

/** Somebody with an account, who starts and quits the app in one folder. */
async function anApp(t: TestContext, place: 'account' | 'mac' = 'account') {
  const folder = temporary(t);
  const mac = await aMac(t, folder);
  const { store } = await mac.begin();
  store.add('task', task(store.lists()[0]?.id ?? '', 'Rice'));
  store.db.close();
  writeFileSync(join(folder, 'place.json'), JSON.stringify({ place }));
  const { getPath } = electronApp;
  electronApp.getPath = (() => folder) as typeof getPath;
  t.after(() => {
    electronApp.getPath = getPath;
    sidebar.chosen = undefined;
    sidebar.offline = undefined;
    sidebar.opened = undefined;
    set(false);
  });
  let quit = () => {};
  const start = async (person: string | null, link: string | null = null) => {
    quit();
    set(false);
    let appWindow: AppWindow | null = null;
    const told: string[] = [];
    const offline = startOffline(() => ({
      ...{ appWindow, lumen: null },
      notices: { changed: () => told.push('notices') },
      showMenu: () => told.push('menu'),
      tellPages: () => told.push('pages'),
    }));
    sidebar.chosen = openChosen(folder);
    sidebar.offline = offline;
    // As the app has it: a link that starts the app may ask at once.
    sidebar.opened = (app) => void (appWindow = app);
    const opened = await openWindow(t, link, undefined, person, mac);
    const { app, thisMac, web } = opened;
    quit = () => {
      app.window.destroy();
      thisMac.close();
    };
    for (let turn = 0; turn < 100 && app.place?.() === null; turn += 1)
      await tick();
    await tick();
    const draw = async () => {
      const page = web().at(-1);
      assert.ok(page);
      await page.draw();
      await tick();
      return page;
    };
    /** Presses the switch, and waits until it is as asked. */
    const turn = async (wanted = !isOn()) => {
      offline.toggle();
      for (let n = 0; n < 100 && isOn() !== wanted; n += 1) await tick();
      for (let n = 0; n < 3; n += 1) await tick();
      assert.equal(isOn(), wanted);
    };
    const open = () => web().filter(({ destroyed }) => !destroyed).length;
    return { ...opened, draw, offline, open, told, turn };
  };
  const file = (name: string): unknown =>
    existsSync(join(folder, name))
      ? JSON.parse(readFileSync(join(folder, name), 'utf8'))
      : null;
  return { file, start };
}

test('signed in and offline: the pages close, this Mac opens, and it lasts', async (t) => {
  const { file, start } = await anApp(t);
  const out = await start('anna');
  await out.draw();
  assert.equal(out.marked().here, false);
  assert.equal(out.marked().offline, false);
  out.press('mail');
  await tick();
  const mail = await out.draw();
  assert.equal(out.front(), mail);

  await out.turn(true);
  assert.equal(out.open(), 0);
  assert.equal(out.front(), 'this mac');
  const { here, offline, signedIn } = out.marked();
  assert.deepEqual([here, offline, signedIn], [true, true, true]);
  assert.deepEqual(out.told, ['menu', 'notices', 'pages']);
  assert.equal(out.app.apps.isOffline(), true);
  assert.equal(out.app.apps.isSignedIn(), true);
  // First whose entries these are, and then why Mail can't come back here.
  assert.equal(seen.boxes.length, 2);
  assert.match(seen.boxes[0]?.detail ?? '', /stays on this Mac.*“Only on this/);
  assert.match(seen.boxes.at(-1)?.message ?? '', /Mail.*Offline mode/);
  // The mode is no choice of a place, and it opens the planner all the same.
  out.press('calendar');
  await tick();
  assert.equal(out.front(), 'this mac');
  assert.equal(out.app.desk().screen, 'calendar');
  assert.deepEqual(file('place.json'), { place: 'account' });
  assert.equal(out.app.place?.(), 'account');

  const again = await start('anna');
  assert.equal(isOn(), true);
  assert.equal(again.web().length, 0);
  assert.equal(again.front(), 'this mac');
  const now = again.marked();
  assert.deepEqual([now.here, now.offline, now.signedIn], [true, true, true]);

  // Online again, Home is that of the account, as it was chosen.
  await again.turn(false);
  assert.equal(again.web().length, 1);
  assert.equal(again.web()[0]?.url, at('/personal?source=sidebar-apps'));
  await again.draw();
  const after = again.marked();
  assert.deepEqual(
    [after.here, after.offline, after.signedIn],
    [false, false, true]
  );
  assert.deepEqual(file('offline.json'), { on: false, turn: 2 });
});

test('unsaved text is asked about, and whoever stays is still online', async (t) => {
  const { file, start } = await anApp(t);
  const out = await start('anna');
  const page = await out.draw();
  page.unsaved = true;
  seen.answer = 0;
  out.offline.toggle();
  for (let n = 0; n < 20; n += 1) await tick();
  assert.equal(seen.questions, 1);
  assert.equal(isOn(), false);
  assert.equal(page.destroyed, false);
  assert.equal(page.unsaved, true);
  assert.equal(out.front(), page);
  assert.equal(out.marked().offline, false);
  assert.equal(file('offline.json'), null);
  // The window goes on as before.
  out.press('mail');
  await tick();
  assert.match((await out.draw()).url, /\/mail\//);

  const second = await start('anna');
  const text = await second.draw();
  text.unsaved = true;
  seen.answer = 1;
  await second.turn(true);
  assert.equal(seen.questions, 1);
  assert.equal(text.destroyed, true);
  assert.equal(second.app.window.isDestroyed(), false);
  assert.equal(second.front(), 'this mac');
});

test('nothing of the website opens while it is on, by whatever way', async (t) => {
  const { start } = await anApp(t);
  const out = await start('anna');
  await out.draw();
  await out.turn(true);
  const { app } = out;
  const made = seen.contents.length;
  const ways: [string, () => void][] = [
    ['an app in the bar', () => out.press('mail')],
    ['the account in the list', () => out.choose('Online')],
    ['a link', () => app.open(at('/personal/tasks'))],
    ['an address', () => app.openAt(at('/mail/personal'), true)],
    ['a page', () => app.apps.openWeb(at('/personal'))],
    ['a sign-in', () => app.apps.signIn(null)],
    ['the way back', () => app.back()],
  ];
  for (const [name, run] of ways) {
    const boxes = seen.boxes.length;
    run();
    for (let n = 0; n < 3; n += 1) await tick();
    assert.equal(out.open(), 0, name);
    assert.equal(seen.contents.length, made, name);
    assert.equal(out.front(), 'this mac', name);
    if (name !== 'the way back')
      assert.equal(seen.boxes.length, boxes + 1, name);
  }
  // The same without an account: also what needs none, such as Storefront.
  await signIn(null);
  await new Promise((resolve) => setTimeout(resolve, 600));
  for (const run of [
    () => out.press('storefront'),
    () => app.apps.signIn(at('/mail/personal')),
    () => app.open(at('/personal/tasks')),
  ]) {
    run();
    for (let n = 0; n < 3; n += 1) await tick();
    assert.equal(out.open(), 0);
  }
  assert.equal(isOn(), true);
});

test('a link that starts the app says that it needs a connection', async (t) => {
  const { start } = await anApp(t);
  const out = await start('anna');
  await out.draw();
  await out.turn(true);
  const again = await start('anna', at('/personal/tasks'));
  assert.equal(again.web().length, 0);
  assert.equal(again.front(), 'this mac');
  assert.equal(seen.boxes.length, 1);
  assert.equal(again.marked().offline, true);
});

test('the question leads online, and to the app that was meant', async (t) => {
  const { file, start } = await anApp(t, 'mac');
  const out = await start('anna');
  assert.equal(out.web().length, 0);
  await out.turn(true);
  // Home was in front, and it stays there.
  assert.equal(seen.boxes.length, 0);
  seen.button = 1;
  out.press('mail');
  for (let n = 0; n < 20 && isOn(); n += 1) await tick();
  await tick();
  assert.equal(isOn(), false);
  const mail = await out.draw();
  assert.match(mail.url, /\/mail\//);
  assert.equal(out.front(), mail);
  assert.equal(out.marked().offline, false);
  assert.deepEqual(file('place.json'), { place: 'mac' });
});

/** Opens the menu of the person. */
function personMenu({ bar }: { bar: FakeContents }): FakeContents {
  bar.ipc.emit('bar:profile', {}, { x: 0, y: 700, width: 200, height: 40 });
  const menu = seen.contents.at(-1);
  assert.equal(menu?.preferences.partition, 'app-profile');
  return menu;
}

test('the menu of the person and the sidebar have the switch', async (t) => {
  const { start } = await anApp(t, 'mac');
  const out = await start('anna');
  const open = () => {
    const menu = personMenu(out);
    menu.emit('dom-ready');
    const [state] = menu.last.get('profile:state') ?? [];
    const { isOffline } = state as { isOffline: boolean };
    return { menu, isOffline };
  };
  const { menu, isOffline } = open();
  assert.equal(isOffline, false);
  menu.ipc.emit('profile:choose', { senderFrame: menu.mainFrame }, 'offline');
  // It closes first, so that a page can ask its question over the window.
  assert.equal(menu.destroyed, true);
  for (let n = 0; n < 20 && !isOn(); n += 1) await tick();
  assert.equal(isOn(), true);
  await tick();
  const after = open();
  assert.equal(after.isOffline, true);
  after.menu.close();

  assert.match(
    decodeURIComponent(out.bar.url),
    /data-press="offline"[^]*?<span>Offline mode<\/span>/
  );
  seen.button = 1;
  out.bar.ipc.emit('bar:press', {}, 'offline');
  for (let n = 0; n < 20 && isOn(); n += 1) await tick();
  assert.equal(isOn(), false);
});

test('“Sign out” in Offline mode says why not, and nobody is signed out', async (t) => {
  const { start } = await anApp(t);
  const out = await start('anna');
  await out.draw();
  await out.turn(true);
  const { value } = website.cookies;
  const signOut = async () => {
    seen.boxes.length = 0;
    const menu = personMenu(out);
    menu.emit('dom-ready');
    menu.ipc.emit('profile:choose', { senderFrame: menu.mainFrame }, 'signOut');
    for (let n = 0; n < 5; n += 1) await tick();
    assert.equal(seen.boxes.length, 1);
    assert.match(seen.boxes[0]?.message ?? '', /Offline mode/);
  };
  const isStillIn = () => {
    assert.equal(website.cookies.value, value);
    assert.equal(out.marked().signedIn, true);
  };
  await signOut();
  isStillIn();
  assert.deepEqual([isOn(), out.open(), out.front()], [true, 0, 'this mac']);
  // Going online from there is no sign-out by itself.
  seen.button = 1;
  await signOut();
  for (let n = 0; n < 20 && isOn(); n += 1) await tick();
  assert.equal(isOn(), false);
  isStillIn();
});

/** Opens the menu of the person, reads it and closes it. */
async function menuOf(out: { bar: FakeContents }): Promise<string> {
  const menu = personMenu(out);
  await tick();
  const html = decodeURIComponent(menu.url);
  menu.ipc.emit('profile:close', { senderFrame: menu.mainFrame });
  return html;
}

test('while an update is downloading, the app says that it is still online', async (t) => {
  const { file, start } = await anApp(t, 'mac');
  const out = await start('anna');
  const label = () => out.offline.items(false)[0]?.label;
  const wait = async () => {
    for (let n = 0; n < 5; n += 1) await tick();
  };
  const ended = begins();
  t.after(ended);
  out.offline.toggle();
  await wait();
  assert.match(seen.boxes.at(-1)?.message ?? '', /waiting for an update/);
  assert.deepEqual([isOn(), out.marked().offline], [false, false]);
  assert.equal(label(), 'Offline mode (waiting for an update)');
  assert.match(await menuOf(out), /<span>Offline mode \(waiting\)<\/span>/);
  assert.equal(file('offline.json'), null);
  // No other download begins, so that it does end.
  assert.equal(mayBegin(), false);

  // Chosen again, it is called off.
  out.offline.toggle();
  await wait();
  assert.deepEqual([label(), mayBegin()], ['Offline mode', true]);
  assert.match(await menuOf(out), /<span>Offline mode<\/span>/);

  out.offline.toggle();
  await wait();
  ended();
  assert.equal(isUnderWay(), false);
  for (let n = 0; n < 20 && !isOn(); n += 1) await tick();
  await tick();
  assert.deepEqual([isOn(), out.marked().offline], [true, true]);
});

test('after a long wait it asks before it closes anything', async (t) => {
  const { start } = await anApp(t);
  const out = await start('anna');
  await out.draw();
  const { now } = Date;
  let later = 0;
  t.mock.method(Date, 'now', () => now() + later);
  const wait = async () => {
    for (let n = 0; n < 5; n += 1) await tick();
  };
  for (const button of [0, 1]) {
    const ended = begins();
    seen.button = button;
    out.offline.toggle();
    await wait();
    later += 60_000;
    ended();
    for (let n = 0; n < 5; n += 1) await wait();
    const asked = seen.boxes.filter(({ message }) =>
      /offline now/.test(message)
    );
    assert.equal(asked.length, button + 1);
    assert.equal(isOn(), button === 1);
    assert.equal(out.open(), button === 1 ? 0 : 1);
  }
});

const LATE_MS = 3_100;
const sleep = (ms: number) => new Promise((next) => setTimeout(next, ms));

/** Home, Mail and Drive of the account, which stay open together. */
async function threePages(t: TestContext) {
  electronApp.used = 0;
  t.after(() => {
    electronApp.used = 1e9;
  });
  const { file, start } = await anApp(t);
  const out = await start('anna');
  const home = await out.draw();
  out.press('mail');
  await tick();
  const mail = await out.draw();
  out.press('drive');
  await tick();
  const drive = await out.draw();
  assert.equal(new Set([home, mail, drive]).size, 3);
  assert.equal(out.open(), 3);
  assert.equal(out.front(), drive);
  /** A busy page has time again, and answers what it was asked before. */
  const wakes = async (page: FakeContents) => {
    page.busy = false;
    page.ipc.emit('page:answering');
    for (let n = 0; n < 5; n += 1) await tick();
  };
  return { ...{ drive, file, home, mail, out, wakes } };
}

test('a page that was late and is kept does not close when it answers', async (t) => {
  const { drive, file, out, wakes } = await threePages(t);
  drive.busy = true;
  seen.answer = 0;
  out.offline.toggle();
  await sleep(LATE_MS);
  await tick();
  assert.equal(seen.questions, 1);
  assert.equal(out.front(), drive);
  await wakes(drive);
  assert.equal(drive.destroyed, false);
  // Nor when it shows another document.
  drive.arrive(at('/drive/personal/more'));
  await tick();
  assert.equal(drive.destroyed, false);
  assert.equal(out.app.window.isDestroyed(), false);
  assert.equal(out.front(), drive);
  assert.deepEqual([isOn(), file('offline.json')], [false, null]);
  assert.equal(seen.questions, 1);
});

test('two late pages are two questions, and the second can still be kept', async (t) => {
  const { drive, home, mail, out, wakes } = await threePages(t);
  mail.busy = true;
  drive.busy = true;
  seen.answer = 1;
  out.offline.toggle();
  await sleep(LATE_MS);
  // The one without anything to say has closed, and one question is answered.
  assert.equal(home.destroyed, true);
  assert.equal(seen.questions, 1);
  assert.deepEqual([mail.destroyed, drive.destroyed], [true, false]);
  assert.equal(isOn(), false);
  drive.unsaved = true;
  seen.answer = 0;
  await wakes(drive);
  assert.equal(seen.questions, 2);
  assert.equal(drive.destroyed, false);
  assert.equal(drive.unsaved, true);
  assert.equal(out.front(), drive);
  await sleep(LATE_MS);
  assert.deepEqual([isOn(), seen.questions], [false, 2]);
});

test('saved, unsaved and late: each page has its own answer', async (t) => {
  const { drive, home, mail, out } = await threePages(t);
  mail.unsaved = true;
  drive.busy = true;
  seen.answer = 1;
  out.offline.toggle();
  for (let n = 0; n < 10; n += 1) await tick();
  assert.deepEqual([home.destroyed, mail.destroyed], [true, true]);
  assert.equal(seen.questions, 1);
  assert.deepEqual([drive.destroyed, isOn()], [false, false]);
  await sleep(LATE_MS);
  for (let n = 0; n < 5; n += 1) await tick();
  assert.equal(seen.questions, 2);
  assert.deepEqual([out.open(), isOn()], [0, true]);
  assert.equal(out.front(), 'this mac');
  assert.equal(out.app.window.isDestroyed(), false);
});

test('a lock while the pages close keeps the one that is late', async (t) => {
  const { drive, out, wakes } = await threePages(t);
  t.after(() => setLocked(false));
  drive.busy = true;
  drive.unsaved = true;
  // Whoever is there now may be somebody else, so nobody is asked.
  seen.answer = 1;
  out.offline.toggle();
  await tick();
  setLocked(true);
  await sleep(LATE_MS);
  assert.deepEqual([seen.questions, isOn()], [0, false]);
  setLocked(false);
  assert.deepEqual([drive.destroyed, drive.unsaved], [false, true]);
  assert.equal(out.app.window.isDestroyed(), false);
  drive.unsaved = false;
  await wakes(drive);
  assert.equal(drive.destroyed, false);
});

test('whoever closes the window meanwhile and then stays is asked once', async (t) => {
  const { drive, out, wakes } = await threePages(t);
  drive.busy = true;
  drive.unsaved = true;
  seen.answer = 0;
  out.offline.toggle();
  await tick();
  out.app.window.close();
  for (let n = 0; n < 5; n += 1) await tick();
  await wakes(drive);
  assert.equal(seen.questions, 1);
  await sleep(LATE_MS);
  assert.equal(seen.questions, 1);
  assert.deepEqual([drive.destroyed, drive.unsaved], [false, true]);
  assert.equal(out.app.window.isDestroyed(), false);
  assert.equal(isOn(), false);
});

/** Offline mode is chosen, and the window closed before every page answers. */
async function closesMeanwhile(t: TestContext, late: 'drive' | 'both') {
  const pages = await threePages(t);
  const { drive, mail, out } = pages;
  drive.busy = true;
  drive.unsaved = true;
  mail.busy = late === 'both';
  out.offline.toggle();
  await tick();
  out.app.window.close();
  for (let n = 0; n < 5; n += 1) await tick();
  return pages;
}

test('whoever stays with a late page keeps it, though the window was closing', async (t) => {
  const { drive, out } = await closesMeanwhile(t, 'drive');
  seen.answer = 0;
  await sleep(LATE_MS);
  assert.equal(seen.questions, 1);
  // The limit of the window has to be over, too.
  await sleep(LATE_MS);
  assert.deepEqual([drive.destroyed, drive.unsaved], [false, true]);
  assert.equal(out.app.window.isDestroyed(), false);
  assert.equal(out.front(), drive);
  assert.deepEqual([seen.questions, isOn()], [1, false]);
});

test('a lock keeps the late page, though the window was closing', async (t) => {
  t.after(() => setLocked(false));
  const { drive, out } = await closesMeanwhile(t, 'drive');
  seen.answer = 1;
  setLocked(true);
  await sleep(LATE_MS * 2);
  assert.equal(seen.questions, 0);
  setLocked(false);
  assert.deepEqual([drive.destroyed, drive.unsaved], [false, true]);
  assert.equal(out.app.window.isDestroyed(), false);
  assert.equal(isOn(), false);
});

test('a window that is closing asks about each late page, too', async (t) => {
  const { drive, mail, out } = await closesMeanwhile(t, 'both');
  seen.answer = 1;
  await sleep(LATE_MS);
  assert.equal(seen.questions, 1);
  assert.deepEqual([mail.destroyed, drive.destroyed], [true, false]);
  seen.answer = 0;
  await sleep(LATE_MS * 2);
  assert.equal(seen.questions, 2);
  assert.deepEqual([drive.destroyed, drive.unsaved], [false, true]);
  assert.equal(out.app.window.isDestroyed(), false);
});

test('a window that is closing goes with its last late page', async (t) => {
  const { drive, out } = await closesMeanwhile(t, 'drive');
  seen.answer = 1;
  await sleep(LATE_MS);
  assert.equal(seen.questions, 1);
  assert.equal(drive.destroyed, true);
  assert.equal(out.app.window.isDestroyed(), true);
});

test('a download that runs is asked about, and ends with a yes only', async (t) => {
  const { start } = await anApp(t, 'mac');
  const out = await start('anna');
  seen.file = join(temporary(t), 'report.csv');
  const download = new FakeDownload('https://tuturuuu.com/report');
  saveDownload(download.event, download.item);
  await tick();
  seen.button = 0;
  out.offline.toggle();
  for (let n = 0; n < 5; n += 1) await tick();
  assert.match(seen.boxes.at(-1)?.message ?? '', /Stop the download/);
  assert.deepEqual([isOn(), download.state], [false, 'progressing']);

  seen.button = 1;
  await out.turn(true);
  assert.equal(download.state, 'cancelled');
  for (let n = 0; n < 5; n += 1) await tick();
  // They have just said so themselves, and nothing was written.
  assert.equal(existsSync(seen.file), false);
  assert.ok(!seen.boxes.some(({ message }) => /wasn’t saved/.test(message)));
});

test('with another question open it says why nothing happens', async (t) => {
  const { start } = await anApp(t);
  const out = await start('anna');
  const page = await out.draw();
  let answer = () => {};
  const other = whileOpen(
    () =>
      new Promise<void>((resolve) => {
        answer = resolve;
      }),
    undefined
  );
  out.offline.toggle();
  for (let n = 0; n < 5; n += 1) await tick();
  assert.match(seen.boxes.at(-1)?.message ?? '', /couldn’t start yet/);
  assert.deepEqual([isOn(), page.destroyed], [false, false]);
  answer();
  await other;
  await out.turn(true);
});

test('a place chosen in the list counts in Offline mode, too', async (t) => {
  const { file, start } = await anApp(t);
  const out = await start('anna');
  await out.draw();
  await out.turn(true);
  // An app that opens here is no choice, and the list is one.
  out.press('calendar');
  await tick();
  assert.deepEqual(file('place.json'), { place: 'account' });
  out.choose('Only on this Mac');
  await tick();
  assert.deepEqual(file('place.json'), { place: 'mac' });

  seen.button = 1;
  out.choose('Online');
  for (let n = 0; n < 20 && isOn(); n += 1) await tick();
  await tick();
  assert.equal(isOn(), false);
  assert.deepEqual(file('place.json'), { place: 'account' });
  const page = await out.draw();
  assert.match(page.url, /\/personal/);
  assert.equal(out.front(), page);
  assert.equal(out.marked().here, false);
});

test('Lumen says that it has no such mode yet, and not that it needs a connection', async (t) => {
  const { start } = await anApp(t, 'mac');
  const out = await start('anna');
  await out.turn(true);
  out.offline.ask('lumen');
  await tick();
  const { message, detail } = seen.boxes.at(-1) ?? {};
  assert.match(message ?? '', /Mira isn’t available/);
  assert.match(detail ?? '', /can’t run in Offline mode yet/);
  assert.doesNotMatch(detail ?? '', /needs a connection/);
});

test('online again, nothing is sent for the time offline, and nothing is lost', async (t) => {
  const { file, start } = await anApp(t);
  const out = await start('anna');
  await out.draw();
  await out.turn(true);
  const { store } = out.thisMac;
  assert.ok(store);
  const list = store.lists()[0]?.id ?? '';
  store.add('task', task(list, 'Made offline'));
  const titles = () =>
    ['Rice', 'Made offline'].filter((title) =>
      JSON.stringify(store.tasks(list)).includes(title)
    );
  assert.deepEqual(titles(), ['Rice', 'Made offline']);
  let sent = 0;
  Object.assign(website, {
    async fetch() {
      sent += 1;
      throw new Error('Nobody has asked for this');
    },
  });
  t.after(() => Reflect.deleteProperty(website, 'fetch'));
  await out.turn(false);
  await out.draw();
  for (let n = 0; n < 10; n += 1) await tick();
  assert.equal(sent, 0);
  // They are on this Mac only, until somebody chooses to copy them.
  assert.deepEqual(titles(), ['Rice', 'Made offline']);
  assert.deepEqual(file('place.json'), { place: 'account' });
});

test('without an account the switch works the same', async (t) => {
  const { start } = await anApp(t);
  const out = await start(null);
  await out.turn(true);
  const { here, offline, signedIn } = out.marked();
  assert.deepEqual([here, offline, signedIn], [true, true, false]);
  await out.turn(false);
  assert.equal(out.web().length, 0);
  assert.equal(out.front(), 'this mac');
});
