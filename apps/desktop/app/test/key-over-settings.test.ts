import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import {
  BrowserWindow,
  app as electron,
  type FakeContents,
  seen,
} from './fake-electron.ts';
import { openWindow, real, tick } from './window-help.ts';

const { askForKey } = await import('../src/main/key-window/key-window.ts');
const { setLocked, whileOpen } = await import('../src/main/lock/state.ts');
const { createSearchPages, createSettingsPages } =
  await import('../src/main/pages/settings-pages.ts');

const QUESTION = { service: 'OpenAI', label: 'Made-up key', works: false };
const KEYS = [
  { type: 'keyDown', key: 'a' },
  { type: 'keyDown', key: 'Escape' },
  { type: 'keyDown', key: 'Return' },
  { type: 'keyDown', key: 'v', meta: true },
];

/** Electron says of every page that it is there. Only then can it be heard. */
const known = (contents: FakeContents) =>
  electron.emit('web-contents-created', {}, real(contents));
/** Which of the keys this page never hears of. */
const stopped = (contents: FakeContents) =>
  KEYS.map((input) => {
    let isStopped = false;
    const preventDefault = () => {
      isStopped = true;
    };
    contents.emit('before-input-event', { preventDefault }, input);
    return isStopped;
  });
const ALL = KEYS.map(() => true);
const NONE = KEYS.map(() => false);

/** The window of the app with its real Settings and search box. */
async function withKeys(t: TestContext) {
  t.after(() => setLocked(false));
  const changed = { run: () => {} };
  const host = {
    calls: async () => ({ ok: true, value: null }) as const,
    openLink() {},
    changed: () => changed.run(),
  };
  const settings = createSettingsPages({ ...host, opened() {} });
  const search = createSearchPages(host);
  const out = await openWindow(
    t,
    undefined,
    undefined,
    'anna',
    undefined,
    null,
    undefined,
    null,
    undefined,
    settings,
    { pages: search, isOn: () => true }
  );
  changed.run = () => out.app.settingsChanged();
  t.after(() => {
    settings.close();
    search.close();
  });
  /** The real window for a key, and the signal that closes it. */
  const ask = (signal: AbortSignal) => {
    const { window } = out.app;
    const answer = askForKey(window, QUESTION, true, 'en', signal);
    const keys = seen.contents.at(-1);
    assert.equal(keys?.preferences.partition, 'server-key');
    known(keys);
    return { answer, keys };
  };
  const behind = [out.page(0), out.bar];
  for (const contents of behind) known(contents);
  const openSettings = async () => {
    settings.open('/settings/models');
    await tick();
    const mine = settings.view?.webContents as unknown as FakeContents;
    assert.ok(mine);
    known(mine);
    return mine;
  };
  return { ask, behind, openSettings, search };
}

test('the window for a key hears the keys over Settings, and nothing behind does', async (t) => {
  const { ask, behind, openSettings } = await withKeys(t);
  const mine = await openSettings();
  const close = new AbortController();
  const { answer, keys } = ask(close.signal);
  assert.deepEqual(stopped(keys), NONE);
  // Only that very page, and no other window that looks like it.
  const other = new BrowserWindow({
    webPreferences: { partition: 'server-key' },
  });
  t.after(() => other.destroy());
  known(other.webContents);
  for (const contents of [...behind, other.webContents])
    assert.deepEqual(stopped(contents), ALL);
  // Settings leaves it the keyboard, and takes it back from the others.
  const { focused } = mine;
  keys.emit('focus');
  await tick();
  assert.equal(mine.focused, focused);
  behind[0]?.emit('focus');
  await tick();
  assert.equal(mine.focused, focused + 1);
  close.abort();
  assert.equal(await answer, null);
  assert.deepEqual(stopped(keys), ALL);
  assert.deepEqual(stopped(mine), NONE);
});

test('a locked app gives the window for a key no key, and closes it', async (t) => {
  const { ask, behind, openSettings } = await withKeys(t);
  const mine = await openSettings();
  // Held open, so that the lock is what stops the keys and not its end.
  const close = new AbortController();
  const { answer, keys } = ask(close.signal);
  assert.deepEqual(stopped(keys), NONE);
  setLocked(true);
  for (const contents of [keys, mine, ...behind])
    assert.deepEqual(stopped(contents), ALL);
  setLocked(false);
  assert.deepEqual(stopped(keys), NONE);
  close.abort();
  assert.equal(await answer, null);
  // As the app opens it, the lock closes it.
  const windows = seen.windows.length;
  const asked = whileOpen((signal) => ask(signal).answer, null);
  const window = seen.windows[windows];
  assert.equal(window?.isDestroyed(), false);
  setLocked(true);
  assert.equal(window?.isDestroyed(), true);
  assert.equal(await asked, null);
  // Unlocking doesn't bring it back.
  setLocked(false);
  await tick();
  assert.equal(seen.windows.length, windows + 1);
});

test('the search box keeps the keys from the window for a key', async (t) => {
  const { ask, search } = await withKeys(t);
  const close = new AbortController();
  const { answer, keys } = ask(close.signal);
  assert.deepEqual(stopped(keys), NONE);
  search.open('/search');
  await tick();
  assert.equal(search.isOpen, true);
  assert.deepEqual(stopped(keys), ALL);
  close.abort();
  assert.equal(await answer, null);
});
