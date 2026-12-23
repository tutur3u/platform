import assert from 'node:assert/strict';
import test from 'node:test';
import { type FakeContents, seen, signIn } from './fake-electron.ts';
import { at, openWindow, tick } from './window-help.ts';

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
  for (const name of ['tasks', 'calendar', 'platform']) {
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
  press('tasks');
  await tick();
  assert.equal(front(), 'this mac');
  assert.equal(marked().active, 'tasks');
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
  const { front, marked, page, press, web } = await openWindow(t);
  press('mac');
  await tick();
  assert.equal(front(), 'this mac');
  assert.equal(marked().active, 'mac');
  assert.equal(page(0).visible, false);
  press('platform');
  await tick();
  await page(0).draw();
  await tick();
  assert.equal(front(), page(0));
  assert.equal(page(0).visible, true);
  assert.equal(web().length, 1);
  assert.equal(page(0).history.length, 1);
});

test('the window closes only once what was typed is saved', async (t) => {
  const { app, own } = await signedOut(t);
  const [screens] = own();
  assert.ok(screens);
  screens.unsaved = true;
  seen.answer = 0;
  app.window.close();
  await tick();
  assert.equal(seen.questions, 1);
  assert.equal(app.window.isDestroyed(), false);
  screens.unsaved = false;
  app.window.close();
  await tick();
  assert.equal(seen.questions, 1);
  assert.equal(app.window.isDestroyed(), true);
});
