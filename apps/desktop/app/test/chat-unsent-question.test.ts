import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import {
  app,
  BaseWindow,
  dialog,
  seen,
  signIn,
  website,
} from './fake-electron.ts';
import { openWindow, sidebar, tick } from './window-help.ts';

const { unsentTexts, whoseUnsent } =
  await import('../src/main/chat/account.ts');
const { guardUnsent, maySignOut } =
  await import('../src/main/chat/unsent-question.ts');
const { setLocked } = await import('../src/main/lock/state.ts');
const { goTo } = await import('../src/main/settings/way.ts');
const { useLanguage } = await import('../src/main/language.ts');

const PROJECT = '11111111-1111-4111-8111-111111111111';
const STAYS = 0;
const LEAVES = 1;
const kept = unsentTexts({ changed() {} });

/** There the app goes on without a window. Every computer can check that. */
function onMac(t: TestContext) {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  assert.ok(platform);
  Object.defineProperty(process, 'platform', { ...platform, value: 'darwin' });
  t.after(() => Object.defineProperty(process, 'platform', platform));
}

/** Somebody typed this in Chat and has not sent it. Empty: nothing is left. */
async function type(text: string) {
  const { whose } = await kept.read(PROJECT, null);
  await kept.keep(whose, PROJECT, null, text);
}
const state = {
  window: null as { window: BaseWindow } | null,
  shown: 0,
  /** What the engine was asked, and what it says. */
  engine: [] as (boolean | undefined)[],
  mayStop: true,
};
const guard = () =>
  guardUnsent(
    () => state.window as never,
    () => {
      state.shown += 1;
    },
    () => ({
      async mayClose(unattended) {
        state.engine.push(unattended);
        return state.mayStop;
      },
    })
  );
const mayClose = guard();

async function start(t: TestContext, text = 'Not sent') {
  setLocked(false);
  await signIn('anna');
  await new Promise((resolve) => setTimeout(resolve, 20));
  await type(text);
  state.window = { window: new BaseWindow() };
  // A yes of the test before must not count here.
  guard();
  Object.assign(state, { shown: 0, engine: [], mayStop: true });
  seen.boxes.length = 0;
  seen.button = STAYS;
  const quits = t.mock.method(app, 'quit', () => {});
  t.after(async () => {
    setLocked(false);
    await type('');
    state.window = null;
  });
  /** Tells whether the app would really go now. */
  const quit = async () => {
    let isHeld = false;
    app.emit('before-quit', {
      preventDefault: () => {
        isHeld = true;
      },
    });
    await tick();
    return !isHeld;
  };
  return { quit, quits: () => quits.mock.callCount() };
}

test('quitting asks once about unsent text, and Go Back keeps it', async (t) => {
  await start(t);
  assert.equal(await mayClose(false, true), false);
  const [box] = seen.boxes as unknown as Record<string, unknown>[];
  assert.match(String(box?.message), /unsent text/);
  assert.match(String(box?.detail), /quit Tuturuuu now, this text is lost/);
  // Return and Escape both stay.
  assert.deepEqual([box?.defaultId, box?.cancelId], [STAYS, STAYS]);
  assert.equal((await kept.read(PROJECT, null)).text, 'Not sent');
  // The engine isn't stopped for somebody who stays.
  assert.deepEqual(state.engine, []);

  seen.button = LEAVES;
  assert.equal(await mayClose(false, true), true);
  assert.equal(seen.boxes.length, 2);
  assert.deepEqual(state.engine, [false]);
});

test('after that yes the app quits without a second question', async (t) => {
  const { quit } = await start(t);
  seen.button = LEAVES;
  assert.equal(await mayClose(false, true), true);
  state.window = null;
  assert.equal(await quit(), true);
  assert.equal(seen.boxes.length, 1);
});

test('a yes doesn’t count when the engine then keeps the app open', async (t) => {
  const { quit } = await start(t);
  seen.button = LEAVES;
  state.mayStop = false;
  assert.equal(await mayClose(false, true), false);
  state.window = null;
  seen.button = STAYS;
  assert.equal(await quit(), false);
  assert.equal(seen.boxes.length, 2);
});

test('with nothing unsent nobody is asked', async (t) => {
  const { quit } = await start(t, '');
  assert.equal(await mayClose(false, true), true);
  state.window = null;
  assert.equal(await quit(), true);
  assert.equal(maySignOut(new BaseWindow() as never), true);
  assert.deepEqual(seen.boxes, []);
});

test('an update never quits over unsent text, and asks nobody', async (t) => {
  await start(t);
  assert.equal(await mayClose(true), false);
  assert.deepEqual(seen.boxes, []);
});

test('on a Mac closing only the window asks nothing, and quitting later does', async (t) => {
  onMac(t);
  const { quit, quits } = await start(t);
  assert.equal(await mayClose(), true);
  assert.deepEqual(seen.boxes, []);
  state.window = null;
  assert.equal(await quit(), false);
  assert.equal(seen.boxes.length, 1);
  // The window comes back with the text.
  assert.equal(state.shown, 1);
  assert.equal(quits(), 0);

  seen.button = LEAVES;
  assert.equal(await quit(), false);
  assert.equal(quits(), 1);
  assert.equal(await quit(), true);
  assert.equal(seen.boxes.length, 2);
});

test('while a window is there, the window asks and not the app', async (t) => {
  const { quit } = await start(t);
  assert.equal(await quit(), true);
  assert.deepEqual(seen.boxes, []);
});

test('a locked app gives nothing up', async (t) => {
  const { quit, quits } = await start(t);
  seen.button = LEAVES;
  setLocked(true);
  assert.equal(await mayClose(false, true), false);
  state.window = null;
  assert.equal(await quit(), false);
  assert.equal(quits(), 0);
  assert.equal(state.shown, 1);
  setLocked(false);
  assert.equal((await kept.read(PROJECT, null)).text, 'Not sent');
});

test('signing out asks only about text of that account', async (t) => {
  await start(t);
  const window = new BaseWindow() as never;
  assert.equal(await maySignOut(window), false);
  const [box] = seen.boxes as unknown as Record<string, unknown>[];
  assert.match(String(box?.detail), /sign out, this text is deleted/);
  assert.deepEqual([box?.defaultId, box?.cancelId], [STAYS, STAYS]);
  seen.button = LEAVES;
  assert.equal(await maySignOut(window), true);
  // Only the real sign-out deletes it: the website may still ask.
  assert.equal((await kept.read(PROJECT, null)).text, 'Not sent');
  await type('');
  // Typed by nobody in particular, it stays for whoever has no account.
  await signIn(null);
  await new Promise((resolve) => setTimeout(resolve, 800));
  await type('Of nobody');
  assert.equal(whoseUnsent(), 'nobody');
  assert.equal(maySignOut(window), true);
});

/** Boxes that stay open until the test answers, however late that is. */
function held(t: TestContext) {
  const open: {
    box: { message: string; detail: string; buttons: string[] };
    signal: AbortSignal;
    press(button: number): void;
    fail(): void;
  }[] = [];
  t.mock.method(dialog, 'showMessageBox', (...given: unknown[]) => {
    const box = given.at(-1) as (typeof open)[0]['box'] & {
      signal: AbortSignal;
    };
    const { promise, resolve, reject } = Promise.withResolvers<{
      response: number;
    }>();
    open.push({
      ...{ box, signal: box.signal },
      press: (response) => resolve({ response }),
      fail: () => reject(new Error('No box')),
    });
    return promise;
  });
  return open;
}
const changing = () =>
  website.cookies.emit('changed', {}, { name: 'sb-test-auth-token' });
const settled = () => new Promise((resolve) => setTimeout(resolve, 150));
const aWindow = () => new BaseWindow() as never;

test('a yes counts only for the sign-in that was asked', async (t) => {
  for (const later of [[], ['ben'], ['ben', 'anna']]) {
    for (const why of ['quit', 'signOut'] as const) {
      await start(t);
      const open = held(t);
      const answer =
        why === 'quit' ? mayClose(false, true) : maySignOut(aWindow());
      await tick();
      assert.match(open[0]?.box.message ?? '', /unsent text/);
      assert.equal(open[0]?.signal.aborted, false);
      changing();
      // The box goes at once, before anybody knows who comes.
      assert.equal(open[0]?.signal.aborted, true);
      for (const name of later) await signIn(name);
      open[0]?.press(LEAVES);
      assert.equal(await answer, false, `${why} ${later}`);
      await settled();
      t.mock.restoreAll();
    }
  }
});

test('while nobody can tell who is here, no question says what there is', async (t) => {
  await start(t);
  const open = held(t);
  const check = async () => {
    assert.equal(whoseUnsent(), 'unsure');
    const quit = mayClose(false, true);
    await tick();
    const box = open.at(-1)?.box;
    assert.equal(box?.message, 'Quit Tuturuuu now?');
    assert.doesNotMatch(JSON.stringify(box), /chat|text|account/i);
    open.at(-1)?.press(STAYS);
    assert.equal(await quit, false);
    // Nobody can agree to it, so there is no button for that.
    const out = maySignOut(aWindow());
    await tick();
    assert.deepEqual(open.at(-1)?.box.buttons, ['OK']);
    assert.doesNotMatch(JSON.stringify(open.at(-1)?.box), /chat|text/i);
    open.at(-1)?.press(LEAVES);
    assert.equal(await out, false);
  };
  // In the middle of a change, and with a sign-in that can't be read.
  changing();
  await check();
  const { value } = website.cookies;
  website.cookies.value = 'not readable';
  changing();
  await settled();
  await check();
  website.cookies.value = value;
  changing();
  await settled();
  assert.equal(whoseUnsent(), 'account');
});

test('text typed without an account is not told to whoever signs in', async (t) => {
  await start(t, '');
  await signIn(null);
  await new Promise((resolve) => setTimeout(resolve, 800));
  await type('Of nobody');
  await signIn('ben');
  await settled();
  assert.equal(whoseUnsent(), 'other');
  // Signing out leaves it where it is.
  assert.equal(maySignOut(aWindow()), true);
  assert.deepEqual(seen.boxes, []);
  assert.equal(await mayClose(false, true), false);
  assert.equal(seen.boxes.length, 1);
  assert.doesNotMatch(JSON.stringify(seen.boxes), /chat|text|account/i);
  // An update still waits for it.
  assert.equal(await mayClose(true), false);
  await signIn(null);
  await new Promise((resolve) => setTimeout(resolve, 800));
  assert.equal(whoseUnsent(), 'nobody');
  await type('');
});

test('a box that fails keeps the text, and the next try asks again', async (t) => {
  const { quit, quits } = await start(t);
  const open = held(t);
  const first = mayClose(false, true);
  await tick();
  open[0]?.fail();
  assert.equal(await first, false);
  const second = mayClose(false, true);
  await tick();
  open[1]?.press(LEAVES);
  assert.equal(await second, true);
  const out = maySignOut(aWindow());
  await tick();
  open[2]?.fail();
  assert.equal(await out, false);
  // The same without a window.
  assert.equal(await mayClose(true), false);
  state.window = null;
  assert.equal(await quit(), false);
  open[3]?.fail();
  await tick();
  assert.equal(state.shown, 1);
  assert.equal(await quit(), false);
  open[4]?.press(LEAVES);
  await tick();
  assert.equal(quits(), 1);
  assert.equal(await quit(), true);
  assert.equal(open.length, 5);
});

test('a new window ends the question without one, so nobody is asked twice', async (t) => {
  const { quit, quits } = await start(t);
  const open = held(t);
  state.window = null;
  assert.equal(await quit(), false);
  assert.equal(open.length, 1);
  // The person opens the app again, which makes a new window.
  const again = guard();
  state.window = { window: new BaseWindow() };
  assert.equal(open[0]?.signal.aborted, true);
  open[0]?.press(LEAVES);
  await tick();
  assert.equal(quits(), 0);
  assert.equal(open.length, 1);
  // The next quit is a new one, with a question of its own.
  const next = again(false, true);
  await tick();
  assert.equal(open.length, 2);
  open[1]?.press(LEAVES);
  assert.equal(await next, true);
  state.window = null;
  assert.equal(await quit(), true);
  assert.equal(open.length, 2);
});

test('a yes ends with the attempt it was for', async (t) => {
  const { quit } = await start(t);
  seen.button = LEAVES;
  assert.equal(await mayClose(false, true), true);
  // Something else kept the app, and a new window came.
  guard();
  state.window = null;
  seen.button = STAYS;
  assert.equal(await quit(), false);
  assert.equal(seen.boxes.length, 2);
});

test('both questions are in Vietnamese as well', async (t) => {
  await start(t);
  useLanguage('vi');
  t.after(() => useLanguage('en'));
  await mayClose(false, true);
  await maySignOut(new BaseWindow() as never);
  for (const { message, detail } of seen.boxes as unknown as {
    message: string;
    detail: string;
  }[]) {
    assert.match(message, /chưa gửi/);
    assert.match(detail, /nội dung này sẽ/);
  }
  assert.equal(seen.boxes.length, 2);
});

test('the menu goes to the sign-out page only after a yes', async (t) => {
  await start(t);
  const { bar, page } = await openWindow(t);
  const choose = async () => {
    bar.ipc.emit('bar:profile', {}, { x: 8, y: 700, width: 216, height: 32 });
    await tick();
    const menu = seen.contents
      .filter(({ preferences }) => preferences.partition === 'app-profile')
      .at(-1);
    assert.ok(menu);
    menu.emit('dom-ready');
    menu.ipc.emit('profile:choose', { senderFrame: menu.mainFrame }, 'signOut');
    await tick();
  };
  seen.button = STAYS;
  await choose();
  assert.equal(seen.boxes.length, 1);
  assert.ok(!page(0).url.endsWith('/logout'));
  seen.button = LEAVES;
  await choose();
  assert.equal(page(0).url, 'https://tuturuuu.com/logout');
});

test('Sign out in Settings asks the same, and Go Back keeps the text', async (t) => {
  await start(t);
  const { app: opened, page } = await openWindow(t);
  const choose = async () => {
    goTo({ to: 'account', page: 'signOut' }, opened);
    await tick();
  };
  const before = page(0).url;
  seen.button = STAYS;
  await choose();
  const [box] = seen.boxes as unknown as Record<string, unknown>[];
  assert.match(String(box?.detail), /sign out, this text is deleted/);
  assert.equal(page(0).url, before);
  assert.equal((await kept.read(PROJECT, null)).text, 'Not sent');
  // The other pages of the account take nothing with them.
  goTo({ to: 'account', page: 'plan' }, opened);
  await tick();
  assert.equal(page(0).url, 'https://tuturuuu.com/personal/billing');
  assert.equal(seen.boxes.length, 1);

  seen.button = LEAVES;
  await choose();
  assert.equal(seen.boxes.length, 2);
  assert.equal(page(0).url, 'https://tuturuuu.com/logout');
});

test('the window says whether the whole app ends', async (t) => {
  const heard: unknown[][] = [];
  sidebar.mayClose = async (...said) => {
    heard.push(said);
    return false;
  };
  t.after(() => {
    sidebar.mayClose = undefined;
  });
  const { app: opened } = await openWindow(t);
  const close = async () => {
    opened.window.close();
    for (let turn = 0; turn < 3; turn++) await tick();
  };
  await close();
  app.emit('before-quit', { preventDefault() {} });
  await close();
  // Somebody stayed, so the next close is only that of the window again.
  await close();
  // An update ends the app too, although nobody has chosen to quit.
  assert.equal(
    opened.closeForUpdate?.(() => {}),
    true
  );
  for (let turn = 0; turn < 3; turn++) await tick();
  await close();
  assert.deepEqual(heard, [
    [false, false],
    [false, true],
    [false, false],
    [false, true],
    [false, false],
  ]);
  assert.equal(opened.window.isDestroyed(), false);
});

test('a question that fails keeps the window, and the next close asks again', async (t) => {
  let turns = 0;
  sidebar.mayClose = async () => {
    turns += 1;
    if (turns === 1) throw new Error('No box');
    return true;
  };
  t.after(() => {
    sidebar.mayClose = undefined;
  });
  const { app: opened } = await openWindow(t, null, undefined, null);
  const close = async () => {
    opened.window.close();
    for (let turn = 0; turn < 3; turn++) await tick();
  };
  await close();
  assert.equal(opened.window.isDestroyed(), false);
  await close();
  assert.equal(turns, 2);
});

test('an update that the person starts asks about unsent text first', async (t) => {
  await start(t, '');
  sidebar.mayClose = mayClose;
  t.after(() => {
    sidebar.mayClose = undefined;
  });
  const { app: opened } = await openWindow(t, null, undefined, null);
  await settled();
  await new Promise((resolve) => setTimeout(resolve, 800));
  await type('Not sent');
  state.window = { window: opened.window as never };
  onMac(t);
  let installs = 0;
  const update = async () => {
    const isTaken = opened.closeForUpdate?.(() => void (installs += 1));
    assert.equal(isTaken, true);
    for (let turn = 0; turn < 5; turn++) await tick();
  };
  seen.boxes.length = 0;
  seen.button = STAYS;
  await update();
  assert.equal(seen.boxes.length, 1);
  assert.equal(opened.window.isDestroyed(), false);
  assert.equal(installs, 0);
  assert.equal((await kept.read(PROJECT, null)).text, 'Not sent');

  seen.button = LEAVES;
  await update();
  assert.equal(seen.boxes.length, 2);
  assert.equal(opened.window.isDestroyed(), true);
  // The installer runs once, and after the yes nothing holds it back.
  assert.equal(installs, 1);
});
