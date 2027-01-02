import { activity } from '../src/main/update-activity.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import type { OwnPages } from '../src/main/pages/own-pages.ts';
import { FakeCover } from './covers-help.ts';
import {
  app as electron,
  type FakeContents,
  seen,
  signIn,
} from './fake-electron.ts';
import { at, openWindow, sidebar, tick } from './window-help.ts';

const signedOut = (t: test.TestContext, link: string | null = null) =>
  openWindow(t, link, undefined, null);

/** Someone presses a button of a message of the app. */
const pressIn = (contents: FakeContents | undefined, button: string) =>
  contents?.ipc.emit(
    'this-mac:do',
    { senderFrame: contents.mainFrame },
    button,
    []
  );

test('a new install shows this Mac and asks the website for nothing', async (t) => {
  const { app, front, marked, press, web } = await signedOut(t);
  await tick();
  assert.equal(front(), 'this mac');
  assert.deepEqual(marked(), {
    ...marked(),
    active: 'platform',
    signedIn: false,
  });
  for (const name of ['calendar', 'platform']) {
    press(name);
    await tick();
    assert.equal(marked().active, name);
    assert.equal(front(), 'this mac');
  }
  app.reload();
  app.back();
  app.forward();
  await tick();
  assert.equal(web().length, 0);
});

test('an app of the website asks first, and loads only after a yes', async (t) => {
  const { front, marked, own, press, web } = await signedOut(t);
  press('chat');
  await tick();
  assert.equal(marked().active, 'chat');
  const message = own().at(-1);
  assert.match(message?.url ?? '', /message/);
  assert.equal(web().length, 0);
  // Only the page the app wrote is heard, and only its own buttons.
  message?.ipc.emit('this-mac:do', { senderFrame: {} }, 'sign-in', []);
  pressIn(message, 'restart');
  await tick();
  assert.equal(web().length, 0);
  pressIn(message, 'sign-in');
  await tick();
  assert.equal(web().length, 1);
  assert.match(web()[0]?.url ?? '', /\/chat/);
  // This Mac stays in front until there is something to see.
  assert.equal(front(), 'this mac');
  assert.equal(marked().active, 'user');
  await web()[0]?.draw();
  await tick();
  assert.equal(front(), web()[0]);
});

test('sign-in waits as it was left while someone looks at this Mac', async (t) => {
  const { front, marked, press, web } = await signedOut(t);
  press('user');
  await tick();
  await web()[0]?.draw();
  await tick();
  assert.equal(front(), web()[0]);
  press('calendar');
  await tick();
  assert.equal(front(), 'this mac');
  assert.equal(marked().active, 'calendar');
  press('user');
  await tick();
  await web()[0]?.draw();
  await tick();
  assert.equal(front(), web()[0]);
  assert.equal(web().length, 1);
  assert.equal(web()[0]?.history.length, 1);
});

test('someone who changes their mind stays on this Mac', async (t) => {
  const { front, press, web } = await signedOut(t);
  press('user');
  press('calendar');
  await tick();
  await web()[0]?.draw();
  await tick();
  assert.equal(front(), 'this mac');
});

test('a link asks before it opens the website', async (t) => {
  for (const early of [true, false]) {
    const link = at('/drive/w1/file');
    const { app, front, marked, own, web } = await signedOut(
      t,
      early ? link : null
    );
    if (!early) app.open(link);
    await tick();
    assert.equal(marked().active, 'drive');
    assert.equal(front(), 'this mac');
    assert.equal(web().length, 0);
    pressIn(own().at(-1), 'sign-in');
    await tick();
    assert.equal(web()[0]?.url, link);
  }
});

test('signing out closes every web page and shows this Mac', async (t) => {
  const { front, marked, page, press, web } = await openWindow(t);
  press('drive');
  await tick();
  await page(1).draw();
  assert.equal(marked().signedIn, true);
  await signIn(null);
  // The app looks twice before it believes this.
  await new Promise((resolve) => setTimeout(resolve, 600));
  assert.equal(front(), 'this mac');
  assert.equal(marked().signedIn, false);
  assert.deepEqual(
    web().filter(({ destroyed }) => !destroyed),
    []
  );
  const { length } = web();
  press('platform');
  await tick();
  assert.equal(web().length, length);
});

test('someone who is signed in goes to this Mac and back', async (t) => {
  const { choose, front, marked, page, web } = await openWindow(t);
  assert.equal(marked().here, false);
  choose('Only on this Mac');
  await tick();
  assert.equal(front(), 'this mac');
  assert.equal(marked().active, 'platform');
  assert.equal(marked().here, true);
  assert.equal(page(0).visible, false);
  choose('Online');
  // The sidebar names this Mac for as long as its page is in front.
  assert.deepEqual([marked().here, marked().leaving], [true, true]);
  await tick();
  await page(0).draw();
  await tick();
  assert.equal(front(), page(0));
  assert.deepEqual([marked().here, marked().leaving], [false, false]);
  assert.equal(page(0).visible, true);
  assert.equal(web().length, 1);
  assert.equal(page(0).history.length, 1);
});

test('the app hears once that this Mac is chosen, and once that it no longer is', async (t) => {
  const { choose, page, places, press } = await openWindow(t);
  assert.deepEqual(places, []);
  choose('Only on this Mac');
  await tick();
  assert.deepEqual(places, [true]);
  press('calendar');
  await tick();
  assert.deepEqual(places, [true]);
  choose('Online');
  await tick();
  await page(0).draw();
  await tick();
  assert.deepEqual(places, [true, false]);
});

test('typing after a restart does not invalidate a responsive planner', async (t) => {
  const { app, own } = await signedOut(t);
  const [screens] = own();
  assert.ok(screens);
  screens.unsaved = true;
  assert.equal(await app.desk().healthy(), true);
  assert.equal(await app.desk().save(true), false);
  assert.equal(screens.unsaved, true);
});

test('looking whether the planner answers brings nothing forward', async (t) => {
  const { app, front } = await openWindow(t);
  await tick();
  const before = front();
  assert.notEqual(before, 'this mac');
  for (let count = 0; count < 3; count += 1) {
    app.planner?.ready();
    await app.planner?.healthy();
  }
  await tick();
  assert.equal(front(), before);
  // The menu does bring it forward.
  app.desk();
  await tick();
  assert.equal(front(), 'this mac');
});

test('the window closes only once what was typed is saved', async (t) => {
  const { app, own } = await signedOut(t);
  const [screens] = own();
  assert.ok(screens);
  screens.unsaved = true;
  app.window.close();
  await tick();
  assert.equal(seen.boxes.length, 1);
  assert.equal(seen.boxes[0]?.message, 'Leave without saving?');
  // The app goes on behind this box, so the lock does too.
  assert.equal(seen.questions, 0);
  assert.equal(app.window.isDestroyed(), false);
  screens.unsaved = false;
  app.window.close();
  await tick();
  assert.equal(seen.boxes.length, 1);
  assert.equal(app.window.isDestroyed(), true);
});

test('an update backs off twice without a box and the next normal quit saves again', async (t) => {
  const { app, own } = await signedOut(t);
  const [screens] = own();
  assert.ok(screens && app.quitForUpdate);
  seen.idle = 120;
  t.after(() => {
    seen.idle = 0;
  });
  screens.unsaved = true;
  await Promise.all([app.quitForUpdate(), app.quitForUpdate()]);
  await app.quitForUpdate();
  assert.equal(seen.boxes.length, 0);
  assert.equal(app.window.isDestroyed(), false);
  app.window.close();
  await tick();
  assert.equal(seen.boxes[0]?.message, 'Leave without saving?');
  assert.equal(app.window.isDestroyed(), false);
  screens.unsaved = false;
  app.window.close();
  await tick();
  assert.equal(app.window.isDestroyed(), true);
});

test('typing during the second save cancels an update and manual quit saves again', async (t) => {
  const started = Promise.withResolvers<void>();
  const saved = Promise.withResolvers<boolean>();
  const pages = Object.assign(new FakeCover('apps'), {
    save() {
      started.resolve();
      return saved.promise;
    },
  });
  const { app, own } = await openWindow(
    t,
    null,
    undefined,
    null,
    undefined,
    null,
    undefined,
    pages as unknown as OwnPages
  );
  const [screens] = own();
  assert.ok(screens && app.quitForUpdate);
  seen.idle = 120;
  t.after(() => {
    seen.idle = 0;
  });
  const update = app.quitForUpdate();
  await started.promise;
  screens.unsaved = true;
  activity.used();
  saved.resolve(true);
  await update;
  assert.equal(app.window.isDestroyed(), false);
  assert.equal(seen.boxes.length, 0);
  app.window.close();
  await tick();
  assert.equal(seen.boxes[0]?.message, 'Leave without saving?');
  assert.equal(app.window.isDestroyed(), false);
  screens.unsaved = false;
  app.window.close();
  await tick();
  assert.equal(app.window.isDestroyed(), true);
});

test('moving the mouse stops only an update that nobody asked for', async (t) => {
  for (const isAsked of [false, true]) {
    const started = Promise.withResolvers<void>();
    const saved = Promise.withResolvers<boolean>();
    const pages = Object.assign(new FakeCover('apps'), {
      save() {
        started.resolve();
        return saved.promise;
      },
    });
    const { app } = await openWindow(
      t,
      null,
      undefined,
      null,
      undefined,
      null,
      undefined,
      pages as unknown as OwnPages
    );
    assert.ok(app.quitForUpdate);
    const update = app.quitForUpdate(() => true, undefined, isAsked);
    await started.promise;
    activity.used();
    saved.resolve(true);
    await update;
    assert.equal(app.window.isDestroyed(), isAsked);
  }
});

test('text that comes without a key while it asks the engine is saved', async (t) => {
  const asked = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<boolean>();
  sidebar.mayClose = () => {
    asked.resolve();
    return answer.promise;
  };
  t.after(() => {
    sidebar.mayClose = undefined;
  });
  let text = '';
  let saved: string | null = null;
  const pages = Object.assign(new FakeCover('apps'), {
    save: async () => {
      saved = text;
      return true;
    },
  });
  const { app } = await openWindow(
    ...([t, null, undefined, null, undefined, null, undefined] as const),
    pages as unknown as OwnPages
  );
  const update = app.quitForUpdate?.(() => true, undefined, true);
  await asked.promise;
  text = 'pasted';
  answer.resolve(true);
  await update;
  assert.equal(saved, 'pasted');
  assert.equal(app.window.isDestroyed(), true);
});

test('a fault while the window closes never keeps the app', async (t) => {
  let installs = 0;
  for (const install of [undefined, () => void (installs += 1)]) {
    const { app } = await signedOut(t);
    const quit = t.mock.method(electron, 'quit', () => {});
    const broken = t.mock.method(electron, 'removeListener', () => {
      throw new Error('made up');
    });
    await app.quitForUpdate?.(() => true, install, true);
    assert.equal(app.window.isDestroyed(), true);
    assert.ok(broken.mock.callCount() > 0);
    broken.mock.restore();
    await tick();
    assert.equal(quit.mock.callCount(), install ? 0 : 1);
    quit.mock.restore();
  }
  assert.equal(installs, 1);
});

test('an update can be vetoed at the last moment without arming a later quit', async (t) => {
  const { app } = await signedOut(t);
  assert.ok(app.quitForUpdate);
  seen.idle = 120;
  t.after(() => {
    seen.idle = 0;
  });
  let calls = 0;
  await app.quitForUpdate(() => {
    calls++;
    return false;
  });
  assert.equal(calls, 1);
  assert.equal(app.window.isDestroyed(), false);
  await app.quitForUpdate(() => {
    calls++;
    return true;
  });
  assert.equal(calls, 2);
  assert.equal(app.window.isDestroyed(), true);
});

test('an update that somebody asked for runs only once the window has closed', async (t) => {
  const { app, own } = await signedOut(t);
  const [screens] = own();
  assert.ok(screens && app.closeForUpdate);
  let installs = 0;
  const install = () => void (installs += 1);
  screens.unsaved = true;
  assert.equal(app.closeForUpdate(install), true);
  await tick();
  assert.equal(seen.boxes[0]?.message, 'Leave without saving?');
  assert.equal(app.window.isDestroyed(), false);
  assert.equal(installs, 0);
  // They stayed, so closing the window later installs nothing.
  screens.unsaved = false;
  app.window.close();
  await tick();
  assert.equal(app.window.isDestroyed(), true);
  assert.equal(installs, 0);
});

test('an idle update installs in place of a quit of its own', async (t) => {
  const { app } = await signedOut(t);
  assert.ok(app.quitForUpdate);
  seen.idle = 120;
  t.after(() => {
    seen.idle = 0;
  });
  let installs = 0;
  const install = () => void (installs += 1);
  await app.quitForUpdate(() => false, install);
  assert.equal(installs, 0);
  await app.quitForUpdate(() => true, install);
  assert.equal(app.window.isDestroyed(), true);
  assert.equal(installs, 1);
});

test('before it leaves by itself, the window asks every page and nobody else', async (t) => {
  const pages = new FakeCover('apps');
  const { app, own } = await openWindow(
    ...([t, null, undefined, null, undefined, null, undefined] as const),
    pages as unknown as OwnPages
  );
  const [screens] = own();
  assert.ok(screens && app.isDone);
  assert.equal(await app.isDone(), true);
  screens.unsaved = true;
  assert.equal(await app.isDone(), false);
  screens.unsaved = false;
  pages.saves = false;
  assert.equal(await app.isDone(), false);
  assert.equal(seen.boxes.length, 0);
  assert.equal(app.window.isDestroyed(), false);
});
