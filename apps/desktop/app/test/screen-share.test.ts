import assert from 'node:assert/strict';
import test from 'node:test';
import { setLocked } from '../src/main/lock/state.ts';
import { stringsFor } from '../src/main/strings.ts';
import { FakeContents, ipcMain, seen } from './fake-electron.ts';
import { macOS, meet, ROOM, sharing, tick } from './share-help.ts';
import { at, openWindow } from './window-help.ts';

const { hardenSession } = await import('../src/main/session.ts');
const { startScreenShare } = await import('../src/main/screen-share/start.ts');
const { answerShareWindow } =
  await import('../src/main/screen-share/window.ts');

test('the person chooses in the panel, and the sound stays off', async (t) => {
  const all = await meet(t);
  const { answers, contents, crashed, newWay, page, share } = all;
  const { start, toolbar, window } = all;
  assert.equal(await newWay(), true);
  assert.deepEqual(answers, [{ video: { id: 'window:7:0', name: '' } }]);
  assert.equal(start()?.motion, false);
  assert.equal(window()?.isProtected, true);
  assert.equal(toolbar()?.isProtected, true);
  assert.equal(page.throttled, false);
  share.ended(contents);
  assert.equal(window(), undefined);
  assert.equal(toolbar(), undefined);
  assert.equal(page.throttled, true);
  assert.equal(crashed.count, 0);
});

test('the sound comes without that of the call, and each time anew', async (t) => {
  const all = await sharing(t, { id: 'screen:1:0', sound: true, motion: true });
  const { answers, choose, contents, newWay, share, start, takeSound } = all;
  // The picture comes first, and waits for no question about the sound.
  assert.equal(answers[0]?.audio, undefined);
  assert.equal(all.words?.sound, true);
  assert.equal(all.words?.motion, true);
  assert.equal(takeSound()?.audio, 'loopbackWithoutChrome');
  share.sound(contents, true);
  share.ended(contents);
  choose({ id: 'screen:1:0' });
  await newWay();
  assert.equal(start()?.sound, false);
  assert.equal(takeSound(), undefined);
});

// macOS asks the person before an app hears the sound of the Mac.
for (const answer of ['yes', 'no', 'none'] as const)
  test(`a slow answer about the sound, here ${answer}, ends no call`, async (t) => {
    const all = await sharing(t, { id: 'window:7:0', sound: true }, () =>
      t.mock.timers.enable({ apis: ['setTimeout'] })
    );
    const { contents, crashed, press, share, switches, takeSound } = all;
    assert.ok(takeSound());
    t.mock.timers.tick(20_000);
    assert.deepEqual(switches(), { sound: false, motion: false });
    // The page stops a sound that comes only now, and says that it has none.
    if (answer !== 'none') share.sound(contents, false);
    t.mock.timers.tick(60_000);
    assert.equal(crashed.count, 0);
    assert.ok(all.toolbar());
    // It can be asked for again, and the share still ends by itself.
    press('sound');
    assert.ok(takeSound());
    share.sound(contents, true);
    assert.deepEqual(switches(), { sound: true, motion: false });
    share.ended(contents);
    assert.equal(all.toolbar(), undefined);
  });

test('the panel shows neither itself nor lets it be chosen', async (t) => {
  const { answers, choose, newWay, page, window } = await meet(t);
  choose({ id: 'window:999:0', sound: true });
  const asked = newWay();
  await tick();
  const panel = window();
  const [pictures] = panel?.webContents.last.get('share-panel:pictures') ?? [];
  assert.deepEqual(
    (pictures as { id: string }[]).map(({ id }) => id),
    ['screen:1:0', 'window:7:0', 'window:8:0']
  );
  assert.equal(panel?.isProtected, true);
  assert.deepEqual(answers, []);
  // The page goes away, and the panel with it.
  page.emit('did-start-navigation', {
    isMainFrame: true,
    isSameDocument: false,
  });
  await asked;
  assert.deepEqual(answers, [null]);
  assert.equal(window(), undefined);
});

test('the old capture is refused', async (t) => {
  const { crashed, oldWay } = await meet(t);
  assert.equal(oldWay(), false);
  assert.equal(crashed.count, 0);
});

test('the old capture behind an announced share closes the page at once', async (t) => {
  const { contents, crashed, oldWay, share } = await meet(t);
  share.ask(contents);
  oldWay();
  assert.equal(crashed.count, 1);
  assert.equal(share.started(contents), null);
});

test('no share without an announcement, a click or the page itself', async (t) => {
  const { answers, newWay, window } = await meet(t);
  assert.equal(await newWay({ announced: false }), false);
  assert.equal(await newWay({ isMainFrame: false }), false);
  await newWay({ userGesture: false });
  await newWay({ frame: {} });
  assert.ok(answers.every((streams) => streams === null));
  assert.equal(window(), undefined);
});

test('no share from other pages, out of sight or while locked', async (t) => {
  const other = await meet(t, at('/tasks/w1'));
  assert.equal(await other.newWay(), false);
  const hidden = await meet(t);
  hidden.leaveFront();
  assert.equal(await hidden.newWay(), false);
  const locked = await meet(t);
  setLocked(true);
  assert.equal(await locked.newWay(), false);
});

test('changing one’s mind is no error', async (t) => {
  const { answers, choose, contents, fail, newWay, share } = await meet(t);
  choose(null);
  await newWay();
  assert.deepEqual(answers, [null]);
  assert.equal(share.started(contents), null);
  assert.equal(fail(), 'cancelled');
});

test('locking the app ends a share, also in a page that does not answer', async (t) => {
  const { crashed, newWay, page, start, window } = await meet(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await newWay();
  start();
  setLocked(true);
  assert.equal(window(), undefined);
  assert.ok(page.last.has('share:stop'));
  t.mock.timers.tick(1_500);
  assert.equal(crashed.count, 1);
});

test('locking the app during the choice refuses what comes of it', async (t) => {
  const { contents, newWay, share } = await meet(t);
  await newWay();
  setLocked(true);
  setLocked(false);
  assert.equal(share.started(contents), null);
});

test('closing the small window ends the share', async (t) => {
  const { newWay, page, start, window } = await meet(t);
  await newWay();
  start();
  window()?.close();
  assert.ok(page.last.has('share:stop'));
});

test('a share without its small window ends, and leaves with the page', async (t) => {
  const { contents, newWay, page, share, start, window } = await meet(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await newWay();
  share.started(contents);
  t.mock.timers.tick(5_000);
  assert.ok(page.last.has('share:stop'));
  share.ended(contents);
  t.mock.timers.reset();
  await newWay();
  start();
  // A download begins like this too, and leaves the page where it is.
  page.emit('did-start-navigation', {
    isMainFrame: true,
    isSameDocument: false,
  });
  assert.ok(window());
  page.emit('did-navigate');
  assert.equal(window(), undefined);
});

test('a page opens the small window once, only while it shares', async (t) => {
  const { contents, newWay, share, start } = await meet(t);
  const open = (url = 'about:blank', name = 'tuturuuu-share') =>
    answerShareWindow(contents, url, name);
  assert.equal(open(), null);
  await newWay();
  assert.equal(open(), null);
  share.started(contents);
  assert.equal(open('https://tuturuuu.com/'), null);
  assert.equal(open('about:blank', 'other'), null);
  assert.equal(open()?.action, 'allow');
  assert.equal(open(), null);
  share.ended(contents);
  await newWay();
  start();
  share.ended(contents);
  assert.equal(open(), null);
});

test('without the permission of macOS the panel says so', async (t) => {
  const { answers, choose, fail, newWay, window } = await meet(t);
  seen.screenAccess = 'denied';
  choose({ id: 'screen:1:0' });
  const asked = newWay();
  await tick();
  const panel = window();
  assert.deepEqual(panel?.webContents.last.get('share-panel:pictures'), [null]);
  assert.deepEqual(answers, []);
  panel?.close();
  await asked;
  assert.deepEqual(answers, [null]);
  assert.equal(fail(), 'cancelled');
});

test('sound and movement can change while sharing', async (t) => {
  const { contents, press, share, switches, takeSound } = await sharing(t);
  press('motion');
  assert.deepEqual(switches(), { sound: false, motion: true });
  press('sound');
  const streams = takeSound();
  assert.equal(streams?.audio, 'loopbackWithoutChrome');
  assert.deepEqual(streams?.video, { id: 'window:7:0', name: '' });
  share.sound(contents, true);
  assert.deepEqual(switches(), { sound: true, motion: true });
  press('sound');
  assert.deepEqual(switches(), { sound: false, motion: true });
});

test('a page takes no more than it was told to while it shares', async (t) => {
  const { contents, crashed, press, share, switches, takeSound, window } =
    await sharing(t);
  // Nobody asked for sound.
  assert.equal(takeSound(), undefined);
  window()?.webContents.emit('input-event', {}, { type: 'mouseUp' });
  share.pressSound(contents);
  assert.equal(takeSound(), undefined);
  share.sound(contents, true);
  assert.equal(switches(), undefined);
  // The person has had sound and turned it off. With a real press in the small
  // window the page may have it again, and only once.
  press('sound');
  assert.ok(takeSound());
  share.sound(contents, true);
  press('sound');
  window()?.webContents.emit('input-event', {}, { type: 'mouseUp' });
  share.pressSound(contents);
  assert.ok(takeSound());
  assert.equal(takeSound(), undefined);
  share.sound(contents, true);
  press('sound');
  // The old way in the place of the sound closes the page.
  press('sound');
  share.permit(
    contents,
    { requestingUrl: contents.getURL(), isMainFrame: true },
    () => {}
  );
  assert.equal(crashed.count, 1);
});

test('something else can be shared without a stop in between', async (t) => {
  const all = await sharing(t);
  const { answers, choose, contents, inPanel, leaveFront, newWay } = all;
  const { page, press, share, start } = all;
  // Another app is in front by then.
  leaveFront();
  choose({ id: 'screen:1:0' });
  press('change');
  await inPanel();
  await tick();
  assert.ok(page.last.has('share:again'));
  assert.equal(page.last.has('share:stop'), false);
  share.ended(contents);
  await newWay({ userGesture: false });
  assert.deepEqual(answers.at(-1), { video: { id: 'screen:1:0', name: '' } });
  assert.ok(start());
  share.ended(contents);
  // The choice was for that one share.
  assert.equal(await newWay(), false);
});

test('a shared screen is hidden as the panel shows, and comes back', async (t) => {
  const all = await sharing(t, { id: 'screen:1:0' });
  const { choose, contents, inPanel, page, press, share, window } = all;
  const small = window();
  choose(null);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  press('change');
  await tick();
  const panel = window();
  assert.notEqual(panel, small);
  // The others still see the screen while the page of the panel loads.
  assert.equal(page.last.has('share:hide'), false);
  panel?.webContents.emit('dom-ready');
  await tick();
  const request = page.last.get('share:hide')?.[0];
  assert.ok(request);
  // An answer to something else is none.
  share.hidden(contents, 0);
  await tick();
  assert.equal(panel?.hidden, true);
  share.hidden(contents, request);
  await tick();
  assert.equal(panel?.hidden, false);
  assert.equal(page.last.has('share:show'), false);
  await inPanel();
  await tick();
  assert.equal(window(), small);
  // Not while the panel may still be on the screen.
  assert.equal(page.last.has('share:show'), false);
  t.mock.timers.tick(300);
  await tick();
  assert.ok(page.last.has('share:show'));
  assert.equal(page.last.has('share:again'), false);
});

test('a page that does not hide the screen gets no panel', async (t) => {
  const all = await sharing(t, { id: 'screen:1:0' });
  const { contents, page, press, share, toolbar, window } = all;
  const small = window();
  toolbar()?.webContents.emit('dom-ready');
  const words = () => toolbar()?.webContents.last.get('share-toolbar:say');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  press('change');
  await tick();
  const panel = window();
  panel?.webContents.emit('dom-ready');
  await tick();
  const request = page.last.get('share:hide')?.[0];
  t.mock.timers.tick(1_000);
  await tick();
  assert.equal(panel?.hidden, true);
  assert.equal(window(), small);
  t.mock.timers.tick(300);
  await tick();
  assert.ok(page.last.has('share:show'));
  assert.deepEqual(words(), ['Couldn’t switch. Try again.']);
  t.mock.timers.tick(6_000);
  assert.deepEqual(words(), ['']);
  // Too late, also for the next time.
  share.hidden(contents, request);
  press('change');
  await tick();
  window()?.webContents.emit('dom-ready');
  await tick();
  assert.notEqual(page.last.get('share:hide')?.[0], request);
  share.hidden(contents, request);
  await tick();
  assert.equal(window()?.hidden, true);
  // The app locks in the meantime.
  setLocked(true);
  setLocked(false);
  share.hidden(contents, page.last.get('share:hide')?.[0]);
  await tick();
  assert.equal(window(), undefined);
});

test('a panel that is slow, or never opens, ends nothing and says so', async (t) => {
  const all = await sharing(t, { id: 'screen:1:0' });
  const { contents, crashed, page, press, share, toolbar, window } = all;
  const small = window();
  toolbar()?.webContents.emit('dom-ready');
  const words = () => toolbar()?.webContents.last.get('share-toolbar:say');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  press('change');
  await tick();
  t.mock.timers.tick(500);
  assert.deepEqual(words(), ['Opening…']);
  t.mock.timers.tick(15_000);
  assert.deepEqual(words(), ['Opening…']);
  window()?.webContents.emit('dom-ready');
  await tick();
  share.hidden(contents, page.last.get('share:hide')?.[0]);
  await tick();
  assert.equal(window()?.hidden, false);
  assert.deepEqual(words(), ['']);
  window()?.close();
  await tick();
  t.mock.timers.tick(300);
  await tick();
  // And once more, with a page that never comes.
  page.last.clear();
  press('change');
  await tick();
  t.mock.timers.tick(20_000);
  await tick();
  assert.equal(window(), small);
  assert.deepEqual(words(), ['Couldn’t switch. Try again.']);
  assert.equal(page.last.has('share:hide'), false);
  assert.equal(crashed.count, 0);
  share.ended(contents);
  // Without a share the page hears that it failed, and Meet says so.
  all.choose(undefined);
  const asked = all.newWay();
  await tick();
  window()?.webContents.emit('render-process-gone');
  await asked;
  assert.equal(all.fail(), 'failed');
});

for (const end of ['Stop', 'a lock'])
  test(`${end} while the panel opens closes it unseen`, async (t) => {
    const all = await sharing(t, { id: 'screen:1:0' });
    const { contents, page, press, share, toolbar, window } = all;
    toolbar()?.webContents.emit('dom-ready');
    press('change');
    await tick();
    const panel = window();
    const { length } = seen.windows;
    // A second press opens no second one.
    press('change');
    await tick();
    if (end === 'Stop') press('stop');
    else setLocked(true);
    panel?.webContents.emit('dom-ready');
    await tick();
    assert.equal(seen.windows.length, length);
    assert.equal(panel?.destroyed, true);
    assert.equal(panel?.hidden, true);
    assert.equal(page.last.has('share:hide'), false);
    assert.equal(page.last.has('share:again'), false);
    share.ended(contents);
    assert.equal(toolbar(), undefined);
  });

test('a screen stays hidden until something else is shared', async (t) => {
  const all = await sharing(t, { id: 'screen:1:0' });
  const { choose, contents, inPanel, page, press, share, window } = all;
  choose({ id: 'window:7:0' });
  press('change');
  await tick();
  window()?.webContents.emit('dom-ready');
  await tick();
  share.hidden(contents, page.last.get('share:hide')?.[0]);
  await tick();
  await inPanel();
  await tick();
  assert.ok(page.last.has('share:again'));
  assert.equal(page.last.has('share:show'), false);
});

test('a shared window stays in view while the panel is open', async (t) => {
  const { page, press, window } = await sharing(t);
  const small = window();
  press('change');
  await tick();
  assert.notEqual(window(), small);
  assert.equal(page.last.has('share:hide'), false);
  window()?.close();
  await tick();
});

test('sound off wins over a capture that is on its way', async (t) => {
  const { contents, press, share, switches, takeSound } = await sharing(t);
  press('sound');
  press('sound');
  assert.deepEqual(switches(), { sound: false, motion: false });
  assert.equal(takeSound(), undefined);
  share.sound(contents, false);
  assert.deepEqual(switches(), { sound: false, motion: false });
  // Electron has given the sound already when the person changes their mind.
  press('sound');
  assert.ok(takeSound());
  press('sound');
  share.sound(contents, true);
  assert.deepEqual(switches(), { sound: false, motion: false });
  // Off and on again: the capture on its way is the one that counts.
  press('sound');
  press('sound');
  press('sound');
  assert.ok(takeSound());
  assert.equal(takeSound(), undefined);
  share.sound(contents, true);
  assert.deepEqual(switches(), { sound: true, motion: false });
});

test('another switch leaves the sound that is on its way', async (t) => {
  const { contents, press, share, switches, takeSound } = await sharing(t);
  press('sound');
  press('motion');
  assert.deepEqual(switches(), { sound: true, motion: true });
  assert.ok(takeSound());
  share.sound(contents, true);
  assert.deepEqual(switches(), { sound: true, motion: true });
});

test('changing one’s mind keeps what is shared', async (t) => {
  const { choose, inPanel, page, press, toolbar } = await sharing(t);
  choose(null);
  press('change');
  await inPanel();
  await tick();
  assert.equal(page.last.has('share:again'), false);
  assert.ok(toolbar());
  press('stop');
  assert.ok(page.last.has('share:stop'));
});

test('another request leaves a share or an open panel as it is', async (t) => {
  const all = await meet(t);
  const { answers, contents, newWay, page, share, start, toolbar } = all;
  const first = newWay();
  assert.equal(share.ask(contents), 0);
  await first;
  assert.ok(answers[0]);
  start();
  assert.equal(share.ask(contents), 0);
  // Also where a request from before reports so late, or the share's own.
  for (const id of [0, 1, 2, undefined])
    assert.equal(share.failed(contents, id, 'NotAllowedError', 'x'), 'failed');
  assert.ok(toolbar());
  share.stop();
  assert.ok(page.last.has('share:stop'));
});

test('a source that is given is not forgotten before the page has let go', async (t) => {
  const { contents, crashed, newWay, share } = await meet(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await newWay();
  setLocked(true);
  setLocked(false);
  assert.equal(share.ask(contents), 0);
  // The page has it, is told to stop, and says that it did.
  assert.equal(share.started(contents), null);
  share.ended(contents);
  t.mock.timers.tick(20_000);
  assert.equal(crashed.count, 0);
  // This one says nothing after that, and the next one nothing at all.
  await newWay();
  setLocked(true);
  setLocked(false);
  assert.equal(share.started(contents), null);
  t.mock.timers.tick(1_500);
  assert.equal(crashed.count, 1);
  await newWay();
  share.stop();
  t.mock.timers.tick(15_000);
  assert.equal(crashed.count, 2);
});

test('a choice for a page that has gone is not for the one after it', async (t) => {
  for (const end of ['did-navigate', 'render-process-gone']) {
    const all = await sharing(t);
    const { choose, contents, inPanel, newWay, page, press, share } = all;
    choose({ id: 'screen:1:0' });
    press('change');
    await inPanel();
    await tick();
    share.ended(contents);
    page.emit(end);
    all.leaveFront();
    assert.equal(await newWay({ userGesture: false }), false);
  }
});

test('the page can neither move nor resize the small window', async (t) => {
  const { window } = await sharing(t);
  let isPrevented = false;
  window()?.webContents.emit('content-bounds-updated', {
    preventDefault() {
      isPrevented = true;
    },
  });
  assert.ok(isPrevented);
});

test('a page is heard by the sharing of its own account only', async (t) => {
  await openWindow(t);
  const inFront: string[] = [];
  const pageOf = (name: string) => {
    const session = {
      registerPreloadScript() {},
      setDisplayMediaRequestHandler() {},
    };
    const foreground = {
      isWanted: () => inFront.push(name) > 0,
      inFront: async () => true,
    };
    const from = [session as never, stringsFor('en'), foreground] as const;
    assert.ok(startScreenShare(...from, 'darwin', '15.0', 'nightly'));
    const page = new FakeContents({});
    page.arrive(ROOM);
    return Object.assign(page, { session });
  };
  const ask = (page: FakeContents, senderFrame: unknown = page.mainFrame) => {
    const event = { sender: page, senderFrame, returnValue: undefined };
    ipcMain.emit('share:ask', event);
    return event.returnValue;
  };
  const [one, two] = [pageOf('one'), pageOf('two')];
  t.after(() => {
    for (const page of [one, two]) page.emit('render-process-gone');
  });
  assert.equal(ask(one), 1);
  assert.deepEqual(inFront, ['one']);
  assert.equal(ask(two), 1);
  assert.deepEqual(inFront, ['one', 'two']);
  assert.equal(ask(two, {}), 0);
});

const CALL = at('/meet/r/abcdefghi-abcdefghi-abcdefgh');
for (const language of ['en', 'vi'] as const)
  test(`Stable shares no screen and offers the browser (${language})`, async (t) => {
    const { app, page, press } = await openWindow(t);
    press('meet');
    await tick();
    await page(1).draw();
    page(1).arrive(CALL);
    page(1).isFocused = () => true;
    const text = stringsFor(language);
    const registered: string[] = [];
    type Request = (...given: unknown[]) => void;
    let request: Request = () => assert.fail('no rule was set');
    const session = {
      setPermissionCheckHandler() {},
      setPermissionRequestHandler: (run: Request) => (request = run),
      setDevicePermissionHandler() {},
      registerPreloadScript: () => registered.push('preload'),
      setDisplayMediaRequestHandler: () => registered.push('capture'),
      on() {},
    };
    const from = [session as never, text, app] as const;
    hardenSession(...from, 'stable');
    const details = { isMainFrame: true, requestingUrl: CALL };
    const answers: boolean[] = [];
    request(
      page(1),
      'display-capture',
      (yes: boolean) => answers.push(yes),
      details
    );
    await tick();
    assert.deepEqual(answers, [false]);
    assert.deepEqual(registered, []);
    assert.equal(seen.boxes.length, 1);
    const box = seen.boxes[0] as unknown as Record<string, unknown>;
    assert.equal(box.message, text.screenSharingNotInVersion);
    assert.ok(String(box.detail).endsWith(CALL));
    assert.deepEqual(box.buttons, [text.linkStay, text.screenSharingOpen]);
    // The same Mac shares in every other build.
    assert.equal(startScreenShare(...from, 'darwin', '26.0', 'stable'), null);
    assert.ok(startScreenShare(...from, 'darwin', '26.0', 'nightly'));
    assert.deepEqual(registered, ['preload', 'capture']);
  });
