import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DATA_NAME,
  OAUTH_CALLBACK_URL,
  OAUTH_START_URL,
  PRODUCT_NAME,
} from '../src/main/config.ts';
import { stringsFor } from '../src/main/strings.ts';
import { ThisMac } from '../src/main/this-mac/this-mac.ts';
import { FakeDownload } from './download-help.ts';
import {
  app,
  dialog,
  type FakeContents,
  type BaseWindow as FakeWindow,
  seen,
  shell,
  type WebContentsView,
} from './fake-electron.ts';
import { snapshot, temporary } from './this-mac-help.ts';
import { at, hardenSession, openWindow, real, tick } from './window-help.ts';

const { setLocked } = await import('../src/main/lock/state.ts');
const { setDoor } = await import('../src/main/lock/curtain.ts');
const { lockPageUrl } = await import('../src/main/lock/lock-page.ts');
const { mustUnlockFirst } = await import('../src/main/lock/ask-first.ts');
const { askToClose, askToOpen } = await import('../src/main/questions.ts');

const SIGN_IN = `${OAUTH_START_URL}?${new URLSearchParams({
  provider: 'google',
  redirect_to: OAUTH_CALLBACK_URL,
  code_challenge: 'a'.repeat(43),
  code_challenge_method: 's256',
})}`;

/** A place for downloads that have not been saved yet. */
const withFolder = (t: test.TestContext) => {
  const folder = temporary(t);
  t.mock.method(app, 'getPath', () => folder);
};

async function lockable(
  t: test.TestContext,
  person: string | null = 'anna',
  start: string | null = at('/personal')
) {
  setLocked(false);
  t.after(() => setLocked(false));
  const asked = { ask: 0, seen: 0 };
  setDoor({
    ask: () => {
      asked.ask += 1;
    },
    seen: () => {
      asked.seen += 1;
    },
    hasTouchId: true,
    failed: false,
  });
  const opened = await openWindow(t, start, undefined, person);
  const window = opened.app.window as unknown as FakeWindow;
  const cover = () => {
    const top = window.contentView.children.at(-1);
    return top === window.stage ? null : (top as WebContentsView);
  };
  return { ...opened, asked, cover, window };
}

test('a locked window shows the lock and nothing else', async (t) => {
  const { app, asked, cover, page, press, web, window } = await lockable(t);
  page(0).getTitle = () => 'A secret title';
  page(0).emit('page-title-updated');
  assert.equal(window.title, 'A secret title');
  assert.equal(cover(), null);

  setLocked(true);
  assert.equal(window.stage.shown, false);
  assert.equal(window.title, PRODUCT_NAME);
  page(0).emit('page-title-updated');
  assert.equal(window.title, PRODUCT_NAME);
  const lock = cover()?.webContents as FakeContents;
  assert.equal(lock.preferences.partition, 'app-lock');
  assert.equal(lock.focused, 1);

  // Clicks, menus and links of what is behind it lead nowhere.
  const pages = web().length;
  press('drive');
  app.openApp('mail');
  await tick();
  assert.equal(web().length, pages);
  // No page takes the keyboard, whatever it does.
  const { focused } = page(0);
  await page(0).draw();
  window.emit('focus');
  assert.equal(page(0).focused, focused);
  assert.equal(lock.focused, 2);
  assert.equal(asked.seen, 1);

  setLocked(false);
  assert.equal(cover(), null);
  assert.equal(window.stage.shown, true);
  assert.equal(lock.destroyed, true);
  assert.equal(window.title, 'A secret title');
  assert.ok(page(0).focused > focused);
});

test('a hidden page that gets the keyboard loses it again', async (t) => {
  const { cover, page, window } = await lockable(t);
  const hidden = page(0);
  app.emit('web-contents-created', {}, hidden);
  hidden.emit('focus');
  await tick();
  assert.equal(cover(), null);

  setLocked(true);
  const lock = cover()?.webContents as FakeContents;
  const { focused } = lock;
  hidden.emit('focus');
  await tick();
  assert.equal(lock.focused, focused + 1);

  // Somebody works in another app, and this one stays behind it.
  window.focused = false;
  hidden.emit('focus');
  await tick();
  assert.equal(lock.focused, focused + 1);

  // Opened again before the keyboard could go back.
  window.focused = true;
  hidden.emit('focus');
  setLocked(false);
  await tick();
  assert.equal(lock.focused, focused + 1);
});

test('no key reaches a page behind the lock', async (t) => {
  const { cover, page } = await lockable(t);
  const reaches = (contents: FakeContents) => {
    let stopped = false;
    const event = {
      preventDefault() {
        stopped = true;
      },
    };
    contents.emit('before-input-event', event, { type: 'keyDown', key: 'a' });
    return !stopped;
  };
  const hidden = page(0);
  app.emit('web-contents-created', {}, hidden);
  assert.equal(reaches(hidden), true);

  setLocked(true);
  const lock = cover()?.webContents as FakeContents;
  app.emit('web-contents-created', {}, lock);
  assert.equal(reaches(hidden), false);
  assert.equal(reaches(lock), true);

  setLocked(false);
  assert.equal(reaches(hidden), true);
});

test('the lock page can ask, and can never open anything', async (t) => {
  const { asked, cover } = await lockable(t);
  setLocked(true);
  await tick();
  const lock = cover()?.webContents as FakeContents;
  lock.ipc.emit('lock:ask', { senderFrame: {} }, 'open');
  lock.ipc.emit('lock:ask', { senderFrame: null });
  assert.equal(asked.ask, 0);
  lock.ipc.emit('lock:ask', { senderFrame: lock.mainFrame }, 'open', true);
  assert.equal(asked.ask, 1);
  assert.ok(cover());
  // Its process ended: the window stays covered, and the page comes back.
  const loads = lock.history.length;
  lock.emit('render-process-gone');
  await tick();
  assert.equal(lock.history.length, loads + 1);
  assert.ok(cover());
});

test('the lock page names nothing of anybody and has no script', () => {
  const read = (hasTouchId: boolean, failed: boolean, locale: string) =>
    decodeURIComponent(lockPageUrl({ hasTouchId, failed }, locale));
  const page = read(true, false, 'en');
  assert.match(page, /Unlock with Touch ID/);
  assert.match(page, /You can also use your Mac password/);
  assert.match(page, /default-src 'none'/);
  assert.doesNotMatch(page, /<script|https?:|encrypt/i);
  assert.doesNotMatch(page, new RegExp(DATA_NAME));
  assert.match(read(false, false, 'en'), /Unlock with your Mac password/);
  assert.match(read(true, true, 'en'), /set one in System Settings/);
  assert.match(read(true, false, 'vi-VN'), /<html lang="vi">[^]*đang khóa/);
});

test('a minimised window leaves the Dock with its picture', async (t) => {
  const { window } = await lockable(t);
  window.minimized = true;
  setLocked(true);
  assert.equal(window.hidden, true);
});

test('a page gets no link, camera, clipboard or download while locked', async (t) => {
  const { app, page } = await lockable(t);
  withFolder(t);
  const links: string[] = [];
  t.mock.method(shell, 'openExternal', async (url: string) => {
    links.push(url);
  });
  const calls: Record<string, (...given: never[]) => unknown> = {};
  const heard: ((event: object, item: object) => void)[] = [];
  hardenSession(
    {
      setPermissionCheckHandler: (run: never) =>
        Object.assign(calls, { check: run }),
      setPermissionRequestHandler: (run: never) =>
        Object.assign(calls, { request: run }),
      setDevicePermissionHandler() {},
      on: (_name: string, run: never) => heard.push(run),
    } as never,
    stringsFor('en'),
    {
      isWanted: (contents) => app.isWanted(contents),
      inFront: (contents) => app.inFront(contents),
    }
  );
  const contents = page(0);
  const may = {
    check: () =>
      calls.check?.(
        ...([contents, 'clipboard-sanitized-write', at('/')] as never[])
      ),
    async request() {
      let answer: unknown;
      const reply = (yes: boolean) => {
        answer = yes;
      };
      calls.request?.(
        ...([
          contents,
          'clipboard-sanitized-write',
          reply,
          { requestingUrl: at('/') },
        ] as never[])
      );
      await tick();
      return answer;
    },
    download() {
      const download = new FakeDownload();
      for (const run of heard) run(download.event, download.item);
      if (!download.stopped) download.finish();
      return !download.stopped;
    },
  };
  const all = async () => [
    may.check(),
    await may.request(),
    may.download(),
    app.isWanted(real(contents)),
    await app.inFront(real(contents)),
  ];
  assert.deepEqual(await all(), [true, true, true, true, true]);
  contents.click('https://example.com/');
  assert.equal(links.length, 1);

  setLocked(true);
  assert.deepEqual(await all(), [false, false, false, false, false]);
  contents.click('https://example.com/');
  assert.equal(links.length, 1);
  // Nor a sign-in, which would show a box over the lock.
  contents.click(SIGN_IN);
  assert.equal(seen.boxes.length, 0);
  setLocked(false);
  contents.click(SIGN_IN);
  assert.equal(seen.boxes.length, 1);
});

test('no box names an address over a locked window', async (t) => {
  const { window } = await lockable(t);
  const ask = () =>
    askToOpen(window as never, stringsFor('en'), 'https://example.com/');
  assert.equal(await ask(), true);
  assert.equal(seen.boxes.length, 1);
  // Somebody else may press the button once it is locked.
  const late = ask();
  setLocked(true);
  assert.equal(await late, false);
  assert.equal(await ask(), false);
  assert.equal(seen.boxes.length, 2);
});

test('the planner reads and answers nothing while locked', async (t) => {
  const { mac, own } = await lockable(t, null, null);
  await tick();
  const page = own().find(({ url }) => url.endsWith('this-mac/'));
  assert.ok(page && mac);
  const call = (name: string) =>
    page.ipc.handlers.get('this-mac:call')?.(
      { senderFrame: page.mainFrame },
      name,
      {}
    ) as Promise<{ ok: boolean }>;
  assert.equal((await call('lists')).ok, true);
  // Asked just before the lock: the answer waits too.
  let answers = 0;
  const count = () => {
    answers += 1;
  };
  void call('lists').then(count);
  setLocked(true);
  void call('counts').then(count);
  for (let turn = 0; turn < 5; turn++) await tick();
  assert.equal(answers, 0);
  setLocked(false);
  for (let turn = 0; turn < 5; turn++) await tick();
  assert.equal(answers, 2);
});

test('the planner writes nothing behind the lock', async (t) => {
  const { mac, own } = await lockable(t, null, null);
  await tick();
  const page = own().find(({ url }) => url.endsWith('this-mac/'));
  assert.ok(page && mac);
  const call = (name: string, value: object = {}) =>
    page.ipc.handlers.get('this-mac:call')?.(
      { senderFrame: page.mainFrame },
      name,
      value
    ) as Promise<{ ok: boolean; value: { name: string }[] }>;
  const names = async () => (await call('lists')).value.map(({ name }) => name);
  const add = (name: string) => {
    const fields = { name, status: 'not_started', colour: 'GRAY' };
    return call('add', { kind: 'list', fields });
  };
  assert.equal((await add('Before')).ok, true);
  const before = snapshot(mac.root);

  setLocked(true);
  const late = add('Behind the lock');
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.deepEqual(snapshot(mac.root), before);
  setLocked(false);
  assert.equal((await late).ok, true);
  assert.ok((await names()).includes('Behind the lock'));
  assert.notDeepEqual(snapshot(mac.root), before);
});

test('the planner refuses a save that the lock overtakes', async (t) => {
  const { mac, own } = await lockable(t, null, null);
  await tick();
  const page = own().find(({ url }) => url.endsWith('this-mac/'));
  assert.ok(page && mac);
  type Saved = { ok: boolean; why?: string; value?: { id: string } };
  const call = (name: string, value: object) =>
    page.ipc.handlers.get('this-mac:call')?.(
      { senderFrame: page.mainFrame },
      name,
      value
    ) as Promise<Saved>;
  const fields = { name: 'Before', status: 'not_started', colour: 'GRAY' };
  const id = (await call('add', { kind: 'list', fields })).value?.id;
  assert.ok(id);
  const before = snapshot(mac.root);

  // The lock comes while the save waits for the store.
  const { storeToWrite } = ThisMac.prototype;
  async function overtaken(this: ThisMac) {
    const store = await storeToWrite.call(this);
    setLocked(true);
    return store;
  }
  const late = t.mock.method(ThisMac.prototype, 'storeToWrite', overtaken);
  const saves: [string, object][] = [
    ['add', { kind: 'list', fields: { ...fields, name: 'Late' } }],
    ['change', { kind: 'list', id, fields: { name: 'Changed' } }],
    ['remove', { kind: 'list', id }],
  ];
  for (const [index, [name, value]] of saves.entries()) {
    const answer = call(name, value);
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(late.mock.callCount(), index + 1, name);
    setLocked(false);
    const { ok, why } = await answer;
    assert.deepEqual({ ok, why }, { ok: false, why: 'failed' }, name);
    assert.deepEqual(snapshot(mac.root), before, name);
  }
  // The same saves work once the app is open again.
  late.mock.restore();
  for (const [name, value] of saves)
    assert.equal((await call(name, value)).ok, true, name);
});

test('nobody can throw away unsaved text of a locked app', async (t) => {
  const { page, window } = await lockable(t);
  page(0).unsaved = true;
  setLocked(true);
  // They would press "Leave", but they never see that question.
  seen.answer = 1;
  window.close();
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(seen.boxes.at(-1)?.message, 'Unlock Tuturuuu first');
  assert.equal(seen.questions, 0);
  assert.equal(window.destroyed, false);
  assert.equal(page(0).destroyed, false);

  setLocked(false);
  window.close();
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(seen.asked, 'Leave without saving?');
  assert.equal(window.destroyed, true);
});

test('"Unlock first" is said once, and goes when the app is open', async (t) => {
  const { window } = await lockable(t);
  const open: AbortSignal[] = [];
  const box = async (_window: unknown, { signal }: { signal: AbortSignal }) => {
    open.push(signal);
    await new Promise((resolve) => signal.addEventListener('abort', resolve));
    return { response: 0 };
  };
  t.mock.method(dialog, 'showMessageBox', box as never);
  const first = () => mustUnlockFirst(window as never);
  assert.equal(first(), false);
  setLocked(true);
  assert.equal(first(), true);
  assert.equal(first(), true);
  assert.equal(open.length, 1);
  setLocked(true);
  assert.equal(open[0]?.aborted, false);
  setLocked(false);
  assert.equal(open[0]?.aborted, true);
  await tick();
  setLocked(true);
  assert.equal(first(), true);
  assert.equal(open.length, 2);
});

test('a question about closing goes when the app locks, and keeps the text', async (t) => {
  const { window } = await lockable(t);
  t.mock.method(dialog, 'showMessageBox', (async (
    _window: unknown,
    { signal }: { signal: AbortSignal }
  ) => {
    await new Promise((resolve) => signal.addEventListener('abort', resolve));
    // Even if macOS calls it "Leave".
    return { response: 1 };
  }) as never);
  const leaves = askToClose(window as never, stringsFor('en'));
  setLocked(true);
  assert.equal(await leaves, false);
});

test('a locked app with everything saved can be closed', async (t) => {
  const { window } = await lockable(t);
  setLocked(true);
  window.close();
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(window.destroyed, true);
});
