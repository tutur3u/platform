import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { createOwnCalls, storeTable } from '../src/main/pages/own-calls.ts';
import type { Libraries } from '../src/main/libraries/libraries.ts';
import type { OwnPages } from '../src/main/pages/own-pages.ts';
import { FirstStart } from '../src/main/this-mac/first-start.ts';
import { FakeCover } from './covers-help.ts';
import { seen, signIn, website } from './fake-electron.ts';
import { aMac, contact, event, task, temporary } from './this-mac-help.ts';
import { at, openWindow, refusal, sidebar, tick } from './window-help.ts';

const { ChosenPlace, openChosen } = await import('../src/main/chosen-place.ts');

/** Longer than the app waits until it believes that somebody signed out. */
const SIGNED_OUT_MS = 600;
const later = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The folder of one app, which starts and quits in it as often as wanted. */
async function anApp(t: TestContext, has: 'entries' | 'nothing' = 'entries') {
  const folder = temporary(t);
  const mac = await aMac(t, folder);
  if (has === 'entries') {
    const { store } = await mac.begin();
    store.add('task', task(store.lists()[0]?.id ?? '', 'Rice'));
    store.add('event', event('Dentist'));
    store.add('contact', contact('Lan'));
    store.db.close();
  }
  t.after(() => {
    sidebar.chosen = undefined;
  });
  let quit = () => {};
  const start = async (
    person: string | null,
    { link = null as string | null, isNew = false } = {}
  ) => {
    quit();
    sidebar.chosen = openChosen(folder);
    const pages = new FakeCover('apps');
    pages.has = (app) => app === 'contacts' || app === 'tasks';
    const first = isNew ? join(folder, 'started') : '/dev/null';
    const opened = await openWindow(
      ...([t, link, undefined, person, mac, null] as const),
      new FirstStart(first, true),
      pages as unknown as OwnPages
    );
    const { app, own, stage, thisMac, web } = opened;
    quit = () => {
      app.window.destroy();
      thisMac.close();
    };
    // It may have to look into the planner first.
    for (let turn = 0; turn < 100 && app.place?.() === null; turn += 1)
      await tick();
    await tick();
    const isOwn = () => (stage().children.at(-1) as unknown) === pages.view;
    /** The page of the website that was asked for last has drawn. */
    const draw = async () => {
      const page = web().at(-1);
      assert.ok(page);
      await page.draw();
      await tick();
      return page;
    };
    /** What the pages of the three apps get when they ask. */
    const entries = async () => {
      const screens = own().find(({ url }) => url.endsWith('//this-mac/'));
      assert.ok(screens);
      const from = { senderFrame: screens.mainFrame };
      const call = screens.ipc.handlers.get('this-mac:call');
      const day = '2026-12-24';
      const range = {
        ...{ from: Date.UTC(2026, 11, 24), to: Date.UTC(2026, 11, 25) },
        ...{ first: day, last: day },
      };
      const contacts = createOwnCalls([storeTable(thisMac)], () => true);
      const page = { project: null, isCurrent: () => true };
      const found = JSON.stringify([
        await call?.(from, 'tasks', { show: 'open' }),
        await call?.(from, 'events', range),
        await contacts('contacts', {}, { wasClicked: () => true, page }),
      ]);
      return ['Rice', 'Dentist', 'Lan'].filter((name) => found.includes(name));
    };
    /** Presses "Sign in", and the button of the page that explains it. */
    const toSignIn = async () => {
      opened.press('user');
      for (let turn = 0; turn < 20; turn += 1) await tick();
      const page = own().find(({ url }) => url.endsWith('/message'));
      if (page?.visible && web().length === 0)
        page.ipc.emit(
          'this-mac:do',
          { senderFrame: page.mainFrame },
          'sign-in',
          []
        );
      await tick();
    };
    return { ...opened, draw, entries, isOwn, pages, toSignIn };
  };
  const file = join(folder, 'place.json');
  const saved = (): unknown =>
    existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
  return { file, folder, saved, start };
}

const ALL = ['Rice', 'Dentist', 'Lan'];

test('signed in with entries here and no choice yet, the app opens on this Mac', async (t) => {
  const { file, saved, start } = await anApp(t);
  assert.equal(saved(), null);
  for (const turn of ['after the update', 'and after it']) {
    const { app, entries, front, isOwn, marked, pages, press, web } =
      await start('anna');
    assert.equal(app.place?.(), 'mac', turn);
    assert.equal(front(), 'this mac');
    // The sidebar names the place, although somebody is signed in.
    const { active, here, signedIn } = marked();
    assert.deepEqual([active, here, signedIn], ['platform', true, true]);
    press('calendar');
    await tick();
    assert.equal(front(), 'this mac');
    assert.equal(app.desk().screen, 'calendar');
    assert.equal(marked().here, true);
    for (const own of ['tasks', 'contacts']) {
      press(own);
      await tick();
      assert.equal(isOwn(), true);
      assert.equal(pages.places.at(-1), `/${own}`);
      assert.equal(marked().here, true);
    }
    assert.deepEqual(await entries(), ALL);
    // The website hears nothing of it.
    assert.equal(web().length, 0);
    assert.deepEqual(saved(), { place: 'mac' });
  }
  assert.equal(statSync(file).mode & 0o777, 0o600);
});

test('a task on Home, its list and the trash open in the page of Tasks', async (t) => {
  const { start } = await anApp(t);
  for (const person of [null, 'anna']) {
    const opened = await start(person);
    const { app, isOwn, marked, own, pages, web } = opened;
    const screens = own().find(({ url }) => url.endsWith('//this-mac/'));
    assert.ok(screens);
    const show = async (entry?: string) => {
      const from = { senderFrame: screens.mainFrame };
      const value = { screen: 'tasks', ...(entry && { entry }) };
      const ask = screens.ipc.handlers.get('this-mac:call');
      assert.deepEqual(await ask?.(from, 'show', value), {
        ...{ ok: true, value: null },
      });
      await tick();
      return pages.places.at(-1);
    };
    assert.equal(await show(), '/tasks');
    assert.equal(await show('trash'), '/tasks/trash');
    const id = '00000000-0000-4000-8000-000000000001';
    assert.equal(await show(id), `/tasks/${id}`);
    assert.equal(isOwn(), true);
    assert.deepEqual([marked().active, marked().here], ['tasks', true]);
    // Home waits behind it as it was.
    assert.equal(app.desk().screen, 'home');
    // The Home that this Mac and accounts share opens them like this.
    pages.item = 'home';
    app.apps.showHere('tasks', id);
    await tick();
    assert.equal(pages.places.at(-1), `/tasks/${id}`);
    assert.equal(marked().active, 'tasks');
    // Nothing that is drawn anew brings Home back by itself.
    const { length } = pages.places;
    app.drawBar();
    app.coverChanged();
    await later(20);
    assert.equal(pages.places.length, length);
    if (!person) continue;
    // A task of the account still opens in its board on the website.
    const board = at(`/tasks/personal/boards/${id}?task=${id}`);
    app.openAt(board, true);
    await tick();
    assert.equal(web().at(-1)?.url, board);
  }
});

test('a sign-in returns to the app that was open, with every entry', async (t) => {
  const { saved, start } = await anApp(t);
  const out = await start(null);
  assert.deepEqual([out.app.place?.(), out.marked().here], ['mac', true]);
  out.press('calendar');
  await out.toSignIn();
  const page = await out.draw();
  assert.equal(out.front(), page);
  // The website asks for a code first. Nothing takes that page away.
  page.arrive(at('/login?step=code'));
  await signIn('anna');
  await out.draw();
  assert.equal(out.front(), page);
  assert.equal(out.app.place?.(), 'mac');
  page.arrive(at('/personal'));
  await tick();
  assert.equal(out.front(), 'this mac');
  assert.equal(out.app.desk().screen, 'calendar');
  const { active, here, signedIn } = out.marked();
  assert.deepEqual([active, here, signedIn], ['calendar', true, true]);
  assert.deepEqual(await out.entries(), ALL);
  assert.deepEqual(saved(), { place: 'mac' });

  // The next start, and then a sign-out: nothing moves and nothing is gone.
  const again = await start('anna');
  assert.equal(again.front(), 'this mac');
  assert.equal(again.web().length, 0);
  assert.deepEqual(await again.entries(), ALL);
  await signIn(null);
  await later(SIGNED_OUT_MS);
  assert.equal(again.front(), 'this mac');
  const left = again.marked();
  assert.deepEqual([left.here, left.signedIn], [true, false]);
  assert.deepEqual(await again.entries(), ALL);
  assert.deepEqual(saved(), { place: 'mac' });
});

test('a sign-in from an own page returns to that page', async (t) => {
  const { start } = await anApp(t);
  const out = await start(null);
  out.press('contacts');
  await tick();
  assert.equal(out.isOwn(), true);
  await out.toSignIn();
  await out.draw();
  assert.equal(out.isOwn(), false);
  await signIn('anna');
  await tick();
  assert.equal(out.isOwn(), true);
  assert.equal(out.pages.places.at(-1), '/contacts');
  const { active, here } = out.marked();
  assert.deepEqual([active, here], ['contacts', true]);
  assert.deepEqual(await out.entries(), ALL);
});

test('a sign-in for one app goes on to that app, and this Mac stays chosen', async (t) => {
  const { saved, start } = await anApp(t);
  const out = await start(null);
  out.app.apps.signIn(at('/mail/personal'));
  await tick();
  const page = await out.draw();
  await signIn('anna');
  await tick();
  assert.equal(out.front(), page);
  assert.equal(page.url, at('/mail/personal'));
  // The label names what is in front, and the apps still open here.
  assert.equal(out.marked().here, false);
  assert.equal(out.app.place?.(), 'mac');
  out.press('tasks');
  await tick();
  assert.equal(out.isOwn(), true);
  assert.equal(out.pages.places.at(-1), '/tasks');
  assert.deepEqual(saved(), { place: 'mac' });
});

test('whoever goes elsewhere during the sign-in is not taken back', async (t) => {
  const { start } = await anApp(t);
  const out = await start(null);
  out.press('calendar');
  await out.toSignIn();
  const page = await out.draw();
  page.arrive(at('/login?step=code'));
  await signIn('anna');
  out.press('mail');
  await tick();
  const mail = await out.draw();
  assert.match(mail.url, /\/mail\//);
  assert.equal(out.front(), mail);
  assert.equal(out.app.place?.(), 'mac');
});

test('an app of the website is only a visit, and says so', async (t) => {
  const { saved, start } = await anApp(t);
  const out = await start('anna');
  out.press('mail');
  await tick();
  const page = await out.draw();
  assert.equal(out.front(), page);
  assert.equal(out.marked().here, false);
  assert.equal(out.app.place?.(), 'mac');
  assert.deepEqual(saved(), { place: 'mac' });
  out.press('contacts');
  await tick();
  assert.equal(out.isOwn(), true);
  assert.equal(out.marked().here, true);
});

test('a chosen workspace opens the same app there, and is remembered', async (t) => {
  const { saved, start } = await anApp(t);
  const out = await start('anna');
  out.press('calendar');
  await tick();
  out.choose('Online');
  await tick();
  const page = await out.draw();
  assert.match(page.url, /\/calendar\//);
  assert.equal(out.front(), page);
  const { active, here } = out.marked();
  assert.deepEqual([active, here], ['calendar', false]);
  assert.equal(out.app.place?.(), 'account');
  assert.deepEqual(saved(), { place: 'account' });

  // Entries on this Mac don't undo the choice.
  const again = await start('anna');
  assert.equal(again.app.place?.(), 'account');
  assert.equal(again.web()[0]?.url, at('/personal'));
  await again.draw();
  again.choose('Only on this Mac');
  await tick();
  assert.equal(again.front(), 'this mac');
  assert.deepEqual(await again.entries(), ALL);
  assert.deepEqual(saved(), { place: 'mac' });
});

test('signed out it is always this Mac, whatever was chosen before', async (t) => {
  const { file, saved, start } = await anApp(t);
  writeFileSync(file, '{"place":"account"}');
  const out = await start(null);
  assert.deepEqual([out.app.place?.(), out.marked().here], ['mac', true]);
  assert.deepEqual(await out.entries(), ALL);
  // Until somebody signs in, that choice stands as it was.
  assert.deepEqual(saved(), { place: 'account' });
});

test('another account finds nothing of the first one, and this Mac as it was', async (t) => {
  const { start } = await anApp(t);
  const out = await start('anna');
  out.press('mail');
  await tick();
  await out.draw();
  await signIn(null);
  await later(SIGNED_OUT_MS);
  // Every page of Anna is gone before anybody else is here.
  assert.ok(out.web().every(({ destroyed }) => destroyed));
  await signIn('ben');
  await tick();
  assert.equal(out.front(), 'this mac');
  assert.ok(out.web().every(({ destroyed }) => destroyed));
  // These never belonged to an account, only to this Mac.
  assert.deepEqual(await out.entries(), ALL);
});

test('with nothing on this Mac, the account opens as before', async (t) => {
  const { saved, start } = await anApp(t, 'nothing');
  const out = await start('anna');
  assert.equal(out.app.place?.(), 'account');
  assert.equal(out.web()[0]?.url, at('/personal'));
  await out.draw();
  const { active, here } = out.marked();
  assert.deepEqual([active, here], ['platform', false]);
  // Nobody has chosen, so the next start looks again.
  assert.equal(saved(), null);
});

test('a planner that cannot open decides nothing for later', async (t) => {
  const { saved, start } = await anApp(t);
  refusal.why = 'source';
  t.after(() => {
    refusal.why = null;
  });
  const out = await start('anna');
  assert.equal(out.app.place?.(), 'account');
  assert.equal(saved(), null);
  refusal.why = null;
  const again = await start('anna');
  assert.equal(again.app.place?.(), 'mac');
  assert.deepEqual(await again.entries(), ALL);
});

test('Home that opens by itself then is no choice either', async (t) => {
  sidebar.home = { isOn: () => true, at() {} };
  refusal.why = 'source';
  t.after(() => {
    sidebar.home = undefined;
    refusal.why = null;
  });
  const { saved, start } = await anApp(t);
  const out = await start('anna');
  assert.equal(out.pages.places.at(-1), '/home');
  assert.equal(out.app.place?.(), 'account');
  out.app.coverChanged();
  assert.deepEqual(
    [out.marked().active, out.marked().here],
    ['platform', false]
  );
  assert.equal(saved(), null);
  refusal.why = null;
  const again = await start('anna');
  assert.equal(again.app.place?.(), 'mac');
  // Both places have the same Home, so it is in front here as well.
  assert.equal(again.isOwn(), true);
  assert.equal(again.pages.places.at(-1), '/home');
  assert.deepEqual(
    [again.marked().active, again.marked().here],
    ['platform', true]
  );
  assert.deepEqual(await again.entries(), ALL);
});

test('vision boards alone are something on this Mac, too', async (t) => {
  const { folder, saved, start } = await anApp(t, 'nothing');
  mkdirSync(join(folder, 'Vision Board'));
  const out = await start('anna');
  assert.equal(out.app.place?.(), 'mac');
  assert.equal(out.front(), 'this mac');
  assert.equal(out.web().length, 0);
  assert.deepEqual(saved(), { place: 'mac' });
});

test('a link opens what it names, also with this Mac chosen', async (t) => {
  const { file, start } = await anApp(t);
  writeFileSync(file, '{"place":"mac"}');
  const link = at('/drive/personal/file');
  const out = await start('anna', { link });
  assert.equal(out.web()[0]?.url, link);
  const page = await out.draw();
  assert.equal(out.front(), page);
  assert.equal(out.app.place?.(), 'mac');
});

test('a sign-in on the first page chooses the account', async (t) => {
  const { saved, start } = await anApp(t, 'nothing');
  const out = await start(null, { isNew: true });
  await out.toSignIn();
  const page = await out.draw();
  await signIn('anna');
  await tick();
  assert.equal(out.app.place?.(), 'account');
  assert.equal(out.front(), page);
  assert.equal(out.marked().here, false);
  assert.deepEqual(saved(), { place: 'account' });
});

test('while a sign-in changes, the window names no place', async (t) => {
  const { start } = await anApp(t);
  const out = await start(null);
  assert.equal(out.app.place?.(), 'mac');
  // The own pages ask again, once there is a place to answer for.
  const told: unknown[] = [];
  out.pages.changed = () => void told.push(out.app.place?.());
  const change = signIn('anna');
  assert.equal(out.app.place?.(), null);
  assert.deepEqual(told, []);
  await change;
  assert.equal(out.app.place?.(), 'mac');
  assert.deepEqual(told, ['mac']);
});

test('a damaged file is no choice, and the file holds only the place', async (t) => {
  const { file, saved, start } = await anApp(t);
  for (const bad of ['', '{"pla', 'null', '[]', '{"place":"web"}']) {
    writeFileSync(file, bad);
    assert.equal(new ChosenPlace(file).now, null, bad);
  }
  const out = await start('anna');
  assert.equal(out.app.place?.(), 'mac');
  assert.equal(readFileSync(file, 'utf8'), '{"place":"mac"}');
  assert.equal(existsSync(`${file}.new`), false);
  assert.deepEqual(saved(), { place: 'mac' });
});

test('a page can switch the place and stays, and Back is on this Mac again', async (t) => {
  const { saved, start } = await anApp(t);
  const out = await start('anna');
  // Its list in the account is another one than here.
  out.pages.has = (app) => app === 'habits';
  out.press('habits');
  await tick();
  out.app.choosePlace?.('account');
  assert.equal(out.isOwn(), true);
  assert.deepEqual([out.app.place?.(), out.marked().here], ['account', false]);
  assert.deepEqual(saved(), { place: 'account' });
  out.app.choosePlace?.('mac');
  assert.deepEqual([out.app.place?.(), out.marked().here], ['mac', true]);
  out.app.choosePlace?.('account');
  // The screens of this Mac lie behind it.
  out.app.back();
  await tick();
  assert.equal(out.front(), 'this mac');
  assert.deepEqual([out.app.place?.(), out.marked().here], ['mac', true]);
  assert.deepEqual(saved(), { place: 'mac' });

  // Signed out, or while that changes, there is nothing to choose.
  const second = await start(null);
  second.app.choosePlace?.('account');
  assert.deepEqual(saved(), { place: 'mac' });
  const change = signIn('anna');
  second.app.choosePlace?.('account');
  await change;
  assert.equal(second.app.place?.(), 'mac');
  assert.deepEqual(saved(), { place: 'mac' });
});

test('without anything here, a new sign-in leads back to the chosen account', async (t) => {
  const { file, saved, start } = await anApp(t, 'nothing');
  writeFileSync(file, '{"place":"account"}');
  const out = await start('anna');
  await out.draw();
  await signIn(null);
  await later(SIGNED_OUT_MS);
  assert.deepEqual([out.app.place?.(), out.front()], ['mac', 'this mac']);
  await out.toSignIn();
  const page = await out.draw();
  await signIn('anna');
  page.arrive(at('/personal'));
  await tick();
  assert.equal(out.app.place?.(), 'account');
  assert.equal(out.front(), page);
  assert.equal(out.marked().here, false);
  assert.deepEqual(saved(), { place: 'account' });
});

test('without anything here and no choice yet, a new sign-in opens the account', async (t) => {
  const { saved, start } = await anApp(t, 'nothing');
  await start('anna');
  assert.equal(saved(), null);
  // The sign-in ended before this start.
  const out = await start(null);
  assert.equal(out.app.place?.(), 'mac');
  await out.toSignIn();
  const page = await out.draw();
  await signIn('anna');
  page.arrive(at('/personal'));
  await tick();
  assert.equal(out.app.place?.(), 'account');
  assert.equal(out.front(), page);
  assert.equal(out.marked().here, false);
  assert.equal(saved(), null);
  const again = await start('anna');
  assert.equal(again.app.place?.(), 'account');
  assert.equal(again.web()[0]?.url, at('/personal'));
});

test('with entries here, a new sign-in stays on this Mac', async (t) => {
  const { file, saved, start } = await anApp(t);
  writeFileSync(file, '{"place":"account"}');
  const out = await start(null);
  await out.toSignIn();
  const page = await out.draw();
  await signIn('anna');
  page.arrive(at('/personal'));
  await tick();
  assert.equal(out.app.place?.(), 'mac');
  assert.equal(out.front(), 'this mac');
  assert.deepEqual(await out.entries(), ALL);
  assert.deepEqual(saved(), { place: 'mac' });
});

test('a sign-in that cannot be read saves no choice', async (t) => {
  const { file, saved, start } = await anApp(t);
  writeFileSync(file, '{"place":"account"}');
  const out = await start(null);
  website.cookies.value = 'base64-broken';
  website.cookies.emit('changed', {}, { name: 'sb-test-auth-token' });
  await later(150);
  assert.deepEqual([out.app.place?.(), out.marked().signedIn], ['mac', true]);
  assert.deepEqual(saved(), { place: 'account' });
});

test('a link that opens during the sign-in is not taken away', async (t) => {
  const { start } = await anApp(t);
  const out = await start(null);
  await out.toSignIn();
  const page = await out.draw();
  page.arrive(at('/login?step=code'));
  await signIn('anna');
  out.app.open(at('/mail/personal'));
  await tick();
  const mail = await out.draw();
  assert.equal(mail.url, at('/mail/personal'));
  assert.equal(out.front(), mail);
});

test('a sign-in from the Apps page returns to it', async (t) => {
  const { start } = await anApp(t);
  const out = await start(null);
  out.press('apps');
  await tick();
  out.app.apps.signIn(null);
  await tick();
  await out.draw();
  await signIn('anna');
  await tick();
  assert.equal(out.isOwn(), true);
  assert.equal(out.pages.places.at(-1), '/apps');
});

test('a sign-out while the first look goes on is what counts', async (t) => {
  const { start } = await anApp(t);
  let look = () => {};
  refusal.looked = new Promise<void>((resolve) => {
    look = resolve;
  });
  t.after(() => {
    refusal.looked = Promise.resolve();
  });
  const out = await start('anna');
  // Nothing opens before it is known where.
  assert.deepEqual([out.app.place?.(), out.web().length], [null, 0]);
  await signIn(null);
  await later(SIGNED_OUT_MS);
  look();
  for (let turn = 0; turn < 20; turn += 1) await tick();
  assert.deepEqual([out.marked().signedIn, out.marked().here], [false, true]);
  assert.equal(out.front(), 'this mac');
  assert.equal(out.web().length, 0);
  assert.deepEqual(await out.entries(), ALL);
});

test('a page that keeps everything here says so, whatever is chosen', async (t) => {
  const { file, saved, start } = await anApp(t);
  writeFileSync(file, '{"place":"account"}');
  const out = await start('anna');
  await out.draw();
  out.pages.has = (app) => app === 'vision' || app === 'contacts';
  out.press('vision');
  await tick();
  assert.equal(out.isOwn(), true);
  assert.deepEqual([out.marked().active, out.marked().here], ['vision', true]);
  // Only the label follows the page. The other apps open in the account.
  assert.equal(out.app.place?.(), 'account');
  assert.deepEqual(saved(), { place: 'account' });

  // Back in the own pages may lead to the contacts of this Mac.
  out.press('apps');
  await tick();
  assert.equal(out.marked().here, false);
  out.pages.go('/contacts');
  out.app.coverChanged();
  assert.deepEqual(
    [out.marked().active, out.marked().here],
    ['contacts', true]
  );
  assert.equal(out.app.place?.(), 'account');
});

test('a chosen workspace opens the same app in it', async (t) => {
  const TEAM = '11111111-1111-4111-8111-111111111111';
  const team = { id: TEAM, name: 'Garden', personal: false };
  sidebar.libraries = {
    all: [team],
    isOffline: false,
    at: (word: string) => (word === TEAM ? team : null),
    hold: () => () => team,
    onChange: () => () => {},
    ...{ opened() {}, shown() {}, staysHere() {} },
    ...{ drawWith: () => undefined, pictureOf: () => '' },
  } as unknown as Libraries;
  t.after(() => {
    sidebar.libraries = null;
  });
  const { saved, start } = await anApp(t);
  const out = await start('anna');
  out.press('calendar');
  await tick();
  out.bar.ipc.emit('bar:press', {}, 'library');
  seen.menu?.choose('Garden');
  await tick();
  const page = await out.draw();
  assert.match(page.url, new RegExp(`/calendar/${TEAM}`));
  assert.equal(out.front(), page);
  assert.equal(out.app.place?.(), 'account');
  assert.deepEqual(saved(), { place: 'account' });
});

test('a system question to the planner chooses nothing', async (t) => {
  const { file, saved, start } = await anApp(t);
  writeFileSync(file, '{"place":"account"}');
  const out = await start('anna');
  await out.draw();
  out.app.desk().ready();
  await tick();
  assert.equal(out.app.place?.(), 'account');
  assert.deepEqual(saved(), { place: 'account' });
});
