import assert from 'node:assert/strict';
import test from 'node:test';
import { AppUse } from '../src/main/app-use.ts';
import {
  type FakeContents,
  app as fakeApp,
  seen,
  signIn,
  WebContentsView,
} from './fake-electron.ts';
import {
  at,
  hardenSession,
  launch,
  openWindow,
  real,
  tick,
} from './window-help.ts';

test('no page may take the keyboard by loading', async (t) => {
  const { page } = await openWindow(t);
  page(0).click(launch('/drive/personal'));
  await tick();
  const focused = page(0).focused;
  assert.equal(page(0).preferences.focusOnNavigation, false);
  assert.equal(page(1).preferences.focusOnNavigation, false);
  assert.equal(page(1).webRtcPolicy, 'default_public_interface_only');
  assert.equal(page(1).focused, 0);
  await page(1).draw();
  assert.equal(page(1).focused, 1);
  assert.equal(page(0).focused, focused);
});

test('a page finishing behind the profile menu leaves it on top with the keyboard', async (t) => {
  const { bar, page, stage } = await openWindow(t);
  page(0).click(launch('/drive/personal'));
  await tick();
  const loading = page(1);
  bar.ipc.emit('bar:profile', {}, { x: 8, y: 700, width: 216, height: 32 });
  await tick();
  const menu = seen.contents.findLast(
    (item) => item.preferences.partition === 'app-profile'
  );
  assert.ok(menu);
  menu.emit('dom-ready');
  const top = stage().children.at(-1);
  assert.ok(top instanceof WebContentsView);
  assert.equal(top.webContents, menu);
  assert.ok(menu.focused > 0);
  await loading.draw();
  await tick();
  assert.equal(stage().children.at(-1), top);
  assert.equal(loading.focused, 0);
  menu.ipc.emit('profile:close', { senderFrame: menu.mainFrame }, false);
  assert.ok(loading.focused > 0);
});

test('a website can only hand over a file, not write one', async (t) => {
  const { page } = await openWindow(t);
  page(0).click(launch('/drive/personal'));
  await tick();
  for (const { preferences } of [page(0), page(1)])
    assert.equal(preferences.disableBlinkFeatures, 'FileSystemAccessLocal');
});

test('a reload asks about unsaved text while the pointer is on a link', async (t) => {
  const { app, page } = await openWindow(t);
  seen.answer = 0;
  page(0).emit('update-target-url', {}, launch('/drive/personal'));
  for (const [index, move] of [
    () => app.reload(),
    () => app.back(),
    () => app.open(at('/personal/settings')),
  ].entries()) {
    page(0).history = [at('/personal/a'), at('/personal')];
    page(0).unsaved = true;
    move();
    await tick();
    assert.equal(seen.questions, index + 1);
    assert.equal(page(0).unsaved, true);
  }
  // A click on that link opens beside the page, so there is nothing to ask.
  page(0).click(launch('/drive/personal'));
  assert.equal(seen.questions, 3);
  assert.equal(page(0).unsaved, true);
  await tick();
  assert.equal(page(1).url, launch('/drive/personal'));
});

test('a workspace change asks about unsaved text in a page behind', async (t) => {
  const { app, page } = await openWindow(t, at('/wiki/w1/page'));
  page(0).unsaved = true;
  page(0).click(launch('/chat/w1'));
  await tick();
  await page(1).draw();
  assert.equal(seen.questions, 0);
  seen.answer = 0;
  page(1).click(at('/chat/w2'));
  // Most pages change their address once more while they start.
  page(1).emit('did-navigate-in-page', {}, at('/chat/w2/inbox'), true);
  await tick();
  assert.equal(seen.questions, 1);
  assert.equal(page(0).destroyed, false);
  assert.equal(page(0).unsaved, true);
  assert.equal(await app.inFront(real(page(0))), true);
  assert.equal(await app.inFront(real(page(1))), false);
});

test('leaving the unsaved page closes it and keeps the new workspace', async (t) => {
  const { app, page } = await openWindow(t, at('/wiki/w1/page'));
  page(0).unsaved = true;
  page(0).click(launch('/chat/w1'));
  await tick();
  await page(1).draw();
  page(1).click(at('/chat/w2'));
  await tick();
  assert.equal(seen.questions, 1);
  assert.equal(page(0).destroyed, true);
  assert.equal(await app.inFront(real(page(1))), true);
});

test('a busy page with unsaved text closes only once it can be asked', async (t) => {
  const { page } = await openWindow(t, at('/wiki/w1/page'));
  page(0).unsaved = true;
  page(0).click(launch('/chat/w1'));
  await tick();
  await page(1).draw();
  page(0).busy = true;
  page(1).click(at('/chat/w2'));
  await tick();
  assert.equal(page(0).destroyed, false);
  assert.equal(seen.questions, 0);
  seen.answer = 0;
  page(0).busy = false;
  page(0).ipc.emit('page:answering');
  await tick();
  assert.equal(seen.questions, 1);
  assert.equal(page(0).destroyed, false);
});

test('the window closes without an error while another app loads', async (t) => {
  const { app, page } = await openWindow(t);
  page(0).click(launch('/drive/personal'));
  await tick();
  const loading = page(1);
  // The page in front goes first; the busy one answers later.
  const close = loading.close.bind(loading);
  loading.close = () => {};
  app.window.close();
  await tick();
  assert.equal(page(0).destroyed, true);
  app.window.emit('focus');
  app.window.emit('resize');
  close();
  assert.equal(app.window.isDestroyed(), true);
});

test('a page may close just before it is shown', async (t) => {
  const { page } = await openWindow(t);
  page(0).click(launch('/drive/personal'));
  await tick();
  page(1).ipc.emit('page:drawn', {}, null);
  await tick();
  page(1).close();
  await new Promise((resolve) => setTimeout(resolve, 120));
  assert.equal(page(1).destroyed, true);
});

test('the window has the colour of the page in front', async (t) => {
  const { app, page, press } = await openWindow(t);
  const colour = () => (app.window as unknown as { colour: string }).colour;
  await page(0).draw([255, 255, 255]);
  assert.equal(colour(), '#ffffff');
  press('drive');
  await tick();
  // It has drawn, but the page before it is still the one in front.
  page(1).ipc.emit('page:drawn', {}, [0, 0, 0]);
  assert.equal(colour(), '#ffffff');
  await tick();
  page(1).ipc.emit('page:shown', {}, [0, 0, 0]);
  assert.equal(colour(), '#000000');
  // Back in an open app: its own colour, also when it says nothing in time.
  press('platform');
  await new Promise((resolve) => setTimeout(resolve, 120));
  assert.equal(colour(), '#ffffff');
  press('drive');
  await tick();
  page(1).ipc.emit('page:shown', {}, [16, 16, 16]);
  assert.equal(colour(), '#101010');
});

test('camera and microphone only for the page in front', async (t) => {
  const { app, page, text } = await openWindow(t);
  type Answer = (allowed: boolean) => void;
  let request = (..._args: unknown[]) => {};
  const target = {
    setPermissionCheckHandler() {},
    setPermissionRequestHandler(handler: typeof request) {
      request = handler;
    },
    setDevicePermissionHandler() {},
    on() {},
  };
  hardenSession(target as unknown as Electron.Session, text, app);
  const answers: boolean[] = [];
  const ask = (contents: FakeContents) => {
    const answer: Answer = (allowed) => answers.push(allowed);
    const details = { requestingUrl: contents.url, mediaTypes: ['audio'] };
    request(contents, 'media', answer, details);
    return tick();
  };
  page(0).click(launch('/meet/personal'));
  await tick();
  await ask(page(1));
  assert.deepEqual(answers, []);
  // Another app is chosen before Meet has drawn.
  page(0).click(launch('/drive/personal'));
  await tick();
  assert.equal(page(1).destroyed, true);
  assert.deepEqual(answers, [false]);

  page(0).click(launch('/meet/personal'));
  await tick();
  await ask(page(3));
  assert.deepEqual(answers, [false]);
  await page(3).draw();
  await tick();
  assert.deepEqual(answers, [false, true]);
});

test('the bar closes Meet when another app is chosen before it has drawn', async (t) => {
  const { app, page, press } = await openWindow(t);
  const choices = [
    () => press('drive'),
    () => app.openApp('calendar'),
    // The app already in front counts as a choice too.
    () => press('platform'),
  ];
  for (const [index, choose] of choices.entries()) {
    const meet = 1 + index * 2;
    press('meet');
    await tick();
    assert.equal(
      page(meet).url,
      at('/meet/personal/meetings?source=sidebar-apps')
    );
    // The same button again does not start over.
    press('meet');
    assert.equal(page(meet).destroyed, false);
    choose();
    await tick();
    assert.equal(page(meet).destroyed, true);
  }
  assert.equal(await app.inFront(real(page(0))), true);
});

test('a click in the bar leaves the keyboard with the page', async (t) => {
  const { bar, page, press } = await openWindow(t);
  assert.equal(bar.preferences.focusOnNavigation, false);
  const before = page(0).focused;
  press('platform');
  assert.equal(page(0).focused, before + 1);
  press('mail');
  await tick();
  assert.equal(page(0).focused, before + 2);
  assert.equal(page(1).focused, 0);
  await page(1).draw();
  assert.equal(page(1).focused, 1);
  assert.equal(bar.focused, 0);
});

test('the bar keeps the workspace and unsaved text through Meet', async (t) => {
  const { page, press } = await openWindow(t, at('/wiki/w2/page'));
  page(0).unsaved = true;
  press('meet');
  await tick();
  await page(1).draw();
  assert.equal(page(0).unsaved, true);
  press('drive');
  await tick();
  assert.equal(seen.questions, 0);
  assert.equal(page(1).url, launch('/drive/w2'));
  assert.equal(page(0).destroyed, false);
});

test('the bar asks before unsaved text in Meet is lost', async (t) => {
  const { app, page, press } = await openWindow(t);
  press('meet');
  await tick();
  await page(1).draw();
  page(1).unsaved = true;
  seen.answer = 0;
  press('platform');
  await tick();
  assert.equal(seen.questions, 1);
  assert.equal(await app.inFront(real(page(1))), true);
  seen.answer = 1;
  press('platform');
  await tick();
  assert.equal(seen.questions, 2);
  assert.equal(page(1).destroyed, true);
  await tick();
  assert.equal(await app.inFront(real(page(0))), true);
});

/** Waits until the window has tidied up or loaded ahead. */
const later = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test('apps load ahead out of sight and never take the front', async (t) => {
  fakeApp.used = 0;
  t.after(() => {
    fakeApp.used = 1e9;
  });
  const { app, page, press } = await openWindow(t);
  await later(1_100);
  assert.equal(page(1).url, launch('/drive/personal'));
  // The web app must not take it for a visit, not even for a moment.
  assert.deepEqual(page(1).seenAtLoad, [false]);
  assert.equal(page(1).visible, false);
  assert.equal(page(1).muted, true);
  assert.equal(page(1).focused, 0);
  assert.equal(await app.inFront(real(page(0))), true);
  press('drive');
  await tick();
  assert.equal(page(1).visible, true);
  assert.equal(page(1).muted, false);
  await page(1).draw();
  assert.equal(await app.inFront(real(page(1))), true);
  assert.equal(page(1).visible, true);
  assert.equal(page(0).visible, false);
});

test('no page of the website loads behind this Mac, and none goes on loading', async (t) => {
  fakeApp.used = 0;
  t.after(() => {
    fakeApp.used = 1e9;
  });
  const { choose, page, web } = await openWindow(t);
  await later(1_050);
  const { length } = web();
  assert.ok(length > 1);
  choose('Only on this Mac');
  await tick();
  assert.deepEqual(
    web().map(({ destroyed }) => destroyed),
    web().map((_page, index) => index > 0)
  );
  await later(1_300);
  assert.equal(web().length, length);
  choose('Online');
  await tick();
  assert.equal(page(0).destroyed, false);
  await later(1_300);
  assert.ok(web().length > length);
  assert.equal(page(length).url, launch('/drive/personal'));
  assert.equal(page(length).visible, false);
});

test('the counts of visits go with the person, also in the first moment', async (t) => {
  /** What the app finds at the start: the visits of this person. */
  const left = (person: string) => {
    const use = new AppUse('/dev/null/app-use.json');
    use.belongsTo(person);
    use.opened('mail', null);
    return use;
  };
  const same = left('anna');
  await openWindow(t, at('/personal'), same);
  assert.equal(same.visited('mail', null), true);
  // Ben left while the app was closed. Anna is the first person it sees.
  const other = left('ben');
  await openWindow(t, at('/personal'), other);
  assert.equal(other.visited('mail', null), false);
  await signIn(null);
  await later(600);
  other.belongsTo('anna');
  assert.equal(other.visited('platform', null), false);
});

test('the last look covers the old app until the chosen one has drawn', async (t) => {
  const { bar, page, press, stage } = await openWindow(t);
  press('drive');
  await tick();
  await page(1).draw();
  // Memory is short, so Home has to go.
  await later(1_100);
  assert.equal(page(0).destroyed, true);
  press('platform');
  await tick();
  assert.equal(stage().pictures, 1);
  // Nobody may type or click in the app underneath.
  assert.equal(page(1).visible, false);
  assert.equal(bar.focused, 1);
  // Choosing the old app again takes the picture away.
  press('drive');
  await tick();
  page(1).ipc.emit('page:shown');
  assert.equal(stage().pictures, 0);
  assert.equal(page(1).visible, true);
  assert.equal(page(1).destroyed, false);
});

test('a captured page never stretches across a resized window', async (t) => {
  const { app, page, press, stage } = await openWindow(t);
  press('drive');
  await tick();
  await page(1).draw();
  await later(1_100);
  assert.equal(page(0).destroyed, true);
  app.window.getContentBounds = () => ({ x: 0, y: 0, width: 990, height: 720 });
  app.window.emit('resize');
  press('platform');
  await tick();
  assert.equal(stage().pictures, 0);
});
