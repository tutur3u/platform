import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { app, BaseWindow, seen, signIn } from './fake-electron.ts';
import { openWindow, sidebar, tick } from './window-help.ts';

const { hasUnsentOfAccount, unsentTexts } =
  await import('../src/main/chat/account.ts');
const { guardUnsent, maySignOut } =
  await import('../src/main/chat/unsent-question.ts');
const { setLocked } = await import('../src/main/lock/state.ts');
const { useLanguage } = await import('../src/main/language.ts');

const PROJECT = '11111111-1111-4111-8111-111111111111';
const STAYS = 0;
const LEAVES = 1;
const kept = unsentTexts({ changed() {} });
const isMac = process.platform === 'darwin';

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
const mayClose = guardUnsent(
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

async function start(t: TestContext, text = 'Not sent') {
  setLocked(false);
  await signIn('anna');
  await new Promise((resolve) => setTimeout(resolve, 20));
  await type(text);
  state.window = { window: new BaseWindow() };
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

test(
  'closing only the window asks nothing, and quitting later does',
  { skip: !isMac },
  async (t) => {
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
  }
);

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
  assert.equal(hasUnsentOfAccount(), false);
  assert.equal(maySignOut(window), true);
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
  assert.deepEqual(heard, [
    [false, false],
    [false, true],
    [false, false],
  ]);
  assert.equal(opened.window.isDestroyed(), false);
});
