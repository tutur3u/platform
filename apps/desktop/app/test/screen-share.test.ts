import assert from 'node:assert/strict';
import test from 'node:test';
import { setLocked } from '../src/main/lock/state.ts';
import { stringsFor } from '../src/main/strings.ts';
import { BrowserWindow, FakeContents, ipcMain, seen } from './fake-electron.ts';
import { at, openWindow, real } from './window-help.ts';

const { ScreenShare } = await import('../src/main/screen-share/share.ts');
const { startScreenShare } = await import('../src/main/screen-share/start.ts');
const { answerShareWindow } =
  await import('../src/main/screen-share/window.ts');

const { macOS } = await import('../src/main/screen-share/elsewhere.ts');
// No test looks at the windows of the Mac it runs on.
macOS.windows = async () =>
  JSON.stringify([
    { id: 8, name: 'Far', path: '', picture: '' },
    { id: 7, name: 'Also near', path: '', picture: '' },
    { id: 'x', name: 1 },
  ]);

const ROOM = at('/meet/r/abc');
type Streams = Electron.Streams | null;
/** Lets the app go on, also while the clock of the test stands still. */
const tick = async () => {
  for (let turn = 0; turn < 10; turn += 1)
    await new Promise((resolve) => setImmediate(resolve));
};

/** A Meet page in front, and Electron as far as it takes part in a capture. */
async function meet(t: test.TestContext, url = ROOM) {
  await openWindow(t);
  seen.screenAccess = 'granted';
  const page = new FakeContents({});
  page.arrive(url);
  let isInFront = true;
  const crashed = { count: 0 };
  Object.assign(page, {
    forcefullyCrashRenderer() {
      crashed.count += 1;
      page.emit('render-process-gone');
    },
  });
  const share = new ScreenShare(
    stringsFor('en'),
    {
      isWanted: () => isInFront,
      inFront: async () => isInFront,
    },
    true
  );
  const contents = real(page);
  /** Of the request that the page made last. */
  let id = 0;
  const fail = () => share.failed(contents, id, 'AbortError', 'x');
  t.after(() => {
    share.stop();
    page.emit('render-process-gone');
    setLocked(false);
  });
  const answers: Streams[] = [];
  /** The windows of sharing: the panel, and later the small one. */
  const window = () =>
    seen.windows.findLast(
      (one): one is BrowserWindow =>
        one instanceof BrowserWindow &&
        !one.destroyed &&
        one.webContents.preferences?.partition !== 'share-toolbar'
    );
  const toolbar = () =>
    seen.windows.findLast(
      (one): one is BrowserWindow =>
        one instanceof BrowserWindow &&
        !one.destroyed &&
        one.webContents.preferences?.partition === 'share-toolbar'
    );
  /** What the person does in the panel. Undefined: nothing yet. */
  let press: unknown = { id: 'window:7:0' };
  const inPanel = async () => {
    const panel = window();
    if (!panel || press === undefined) return;
    const { ipc, mainFrame } = panel.webContents;
    panel.webContents.emit('dom-ready');
    await tick();
    ipc.emit('share-panel:done', { senderFrame: mainFrame }, press);
  };
  /** The page has its stream and opens the small window. */
  const start = () => {
    const words = share.started(contents);
    const answer = answerShareWindow(contents, 'about:blank', 'tuturuuu-share');
    if (words && answer?.action === 'allow') {
      const small = new BrowserWindow({ webPreferences: {} });
      small.focused = false;
      page.emit('did-create-window', small);
    }
    return words;
  };
  /** The new way: Electron runs the handler inside the callback. */
  const newWay = async ({
    frame = page.mainFrame as object,
    userGesture = true,
    isMainFrame = true,
    announced = true,
  } = {}) => {
    if (announced) id = share.ask(contents) || id;
    let allowed = false;
    let choice: Promise<void> | undefined;
    share.permit(contents, { requestingUrl: page.url, isMainFrame }, (yes) => {
      allowed = yes;
      if (yes)
        choice = share.choose(
          { frame, userGesture, audioRequested: true } as never,
          (streams) => answers.push(streams)
        );
    });
    await inPanel();
    await choice;
    return allowed;
  };
  /** The old way: Electron starts the capture and asks nobody. */
  const oldWay = () => {
    let allowed = false;
    share.permit(
      contents,
      { requestingUrl: page.url, isMainFrame: true },
      (yes) => {
        allowed = yes;
      }
    );
    return allowed;
  };
  return {
    ...{ answers, contents, crashed, newWay, oldWay, page, share },
    ...{ fail, inPanel, start, toolbar, window },
    choose(value: unknown) {
      press = value;
    },
    leaveFront() {
      isInFront = false;
    },
  };
}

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
  const { answers, choose, contents, newWay, share, start } = await meet(t);
  choose({ id: 'screen:1:0', sound: true, motion: true });
  await newWay();
  assert.equal(answers[0]?.audio, 'loopbackWithoutChrome');
  assert.equal(start()?.motion, true);
  share.ended(contents);
  choose({ id: 'screen:1:0' });
  await newWay();
  assert.equal(answers[1]?.audio, undefined);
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

/** A share that is on, with the toolbar as the person's hand. */
async function sharing(t: test.TestContext, id = 'window:7:0') {
  const all = await meet(t);
  const { contents, newWay, page, share, start, toolbar } = all;
  all.choose({ id });
  await newWay();
  start();
  const press = (act: string) =>
    toolbar()?.webContents.ipc.emit('share-toolbar:press', {}, act);
  /** The page takes the sound that it was told to, as Electron runs it. */
  const takeSound = () => {
    let allowed = false;
    const streams: Streams[] = [];
    share.permit(
      contents,
      { requestingUrl: page.url, isMainFrame: true },
      (yes) => {
        allowed = yes;
        if (yes)
          void share.choose(
            { frame: page.mainFrame, audioRequested: true } as never,
            (given) => streams.push(given)
          );
      }
    );
    return allowed ? streams[0] : undefined;
  };
  const switches = () => page.last.get('share:switch')?.[0];
  return { ...all, press, switches, takeSound };
}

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

test('a shared screen is hidden before the panel opens, and comes back', async (t) => {
  const all = await sharing(t, 'screen:1:0');
  const { choose, contents, inPanel, page, press, share, window } = all;
  const small = window();
  choose(null);
  press('change');
  await tick();
  const request = page.last.get('share:hide')?.[0];
  assert.equal(window(), small);
  // An answer to something else is none.
  share.hidden(contents, 0);
  await tick();
  assert.equal(window(), small);
  share.hidden(contents, request);
  await tick();
  assert.notEqual(window(), small);
  assert.equal(page.last.has('share:show'), false);
  t.mock.timers.enable({ apis: ['setTimeout'] });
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
  const all = await sharing(t, 'screen:1:0');
  const { contents, page, press, share, window } = all;
  const small = window();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  press('change');
  const request = page.last.get('share:hide')?.[0];
  t.mock.timers.tick(1_000);
  await tick();
  assert.equal(window(), small);
  assert.ok(page.last.has('share:show'));
  // Too late, also for the next time.
  share.hidden(contents, request);
  press('change');
  assert.notEqual(page.last.get('share:hide')?.[0], request);
  share.hidden(contents, request);
  await tick();
  assert.equal(window(), small);
  // The app locks in the meantime.
  setLocked(true);
  setLocked(false);
  share.hidden(contents, page.last.get('share:hide')?.[0]);
  await tick();
  assert.equal(window(), undefined);
});

test('a screen stays hidden until something else is shared', async (t) => {
  const all = await sharing(t, 'screen:1:0');
  const { choose, contents, inPanel, page, press, share } = all;
  choose({ id: 'window:7:0' });
  press('change');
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
    assert.ok(startScreenShare(...from, 'darwin', '15.0'));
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
