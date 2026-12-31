import assert from 'node:assert/strict';
import { createRequire, registerHooks } from 'node:module';
import test from 'node:test';
import {
  BaseWindow,
  BrowserWindow,
  ipcRenderer,
  seen,
  started,
} from './fake-electron.ts';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});
const { askValKey } = await import('../src/main/val/key-entry.ts');
const { useLanguage } = await import('../src/main/language.ts');

async function openSheet() {
  const parent = new BaseWindow();
  const route = new AbortController();
  const result = askValKey(parent as never, route.signal);
  const sheet = seen.windows.at(-1);
  assert.ok(sheet instanceof BrowserWindow);
  await new Promise((resolve) => setImmediate(resolve));
  const page = sheet.webContents;
  const submit = (value: unknown, senderFrame = page.mainFrame) =>
    page.ipc.emit('key:done', { sender: page, senderFrame }, value);
  const html = decodeURIComponent(page.getURL().split(',')[1] ?? '');
  return { parent, route, sheet, page, result, submit, html };
}

test('only the isolated Val sheet submits once to main', async () => {
  const { page, sheet, parent, result, submit, html } = await openSheet();
  assert.match(String(page.preferences.partition), /^key-[0-9a-f-]{36}$/);
  assert.match(String(page.preferences.preload), /\/server-key\.cjs$/);
  assert.equal(page.preferences.sandbox, true);
  assert.equal(page.preferences.contextIsolation, true);
  assert.equal(page.preferences.nodeIntegration, false);
  assert.equal(page.preferences.devTools, false);
  assert.equal(html.match(/<input/g)?.length, 1);
  assert.match(html, /type="password".*autocomplete="off"/);
  assert.match(html, /default-src 'none'/);
  assert.match(
    html,
    /the key is sent to val\.rmit\.edu\.au to load your models\./
  );
  assert.doesNotMatch(html, /<script|synthetic-key/);
  assert.ok(started.request);
  started.request({ url: 'https://example.invalid/' }, (decision) =>
    assert.deepEqual(decision, { cancel: true })
  );
  submit({ key: 'synthetic-key' });
  assert.equal(submit({ key: 'ignored' }), false);
  const key = await result;
  assert.ok(Buffer.isBuffer(key));
  assert.equal(key.toString(), 'synthetic-key');
  key.fill(0);
  assert.equal(sheet.isDestroyed(), true);
  assert.equal(parent.listenerCount('closed'), 0);
  assert.deepEqual(page.told, []);
});

test('Vietnamese notice and a fresh partition for each sheet', async () => {
  useLanguage('vi');
  try {
    const a = await openSheet();
    assert.match(a.html, /khóa được gửi tới val\.rmit\.edu\.au/);
    a.submit(null);
    assert.equal(await a.result, null);
    const b = await openSheet();
    assert.notEqual(a.page.preferences.partition, b.page.preferences.partition);
    b.submit(null);
    assert.equal(await b.result, null);
  } finally {
    useLanguage(null);
  }
});

test('reject other frames, invalid input and stale entry', async () => {
  const parent = new BaseWindow();
  assert.equal(await askValKey(parent as never, AbortSignal.abort()), null);
  assert.equal(seen.windows.at(-1), parent);
  for (const stop of [
    (s: Sheet) => s.route.abort(),
    (s: Sheet) => s.parent.destroy(),
    (s: Sheet) => s.page.emit('render-process-gone'),
    (s: Sheet) => s.page.emit('did-start-navigation'),
    (s: Sheet) => s.sheet.destroy(),
    (s: Sheet) => s.submit({ key: 'synthetic-key' }, { ...s.page.mainFrame }),
    (s: Sheet) => s.submit({ key: 'contains spaces' }),
    (s: Sheet) => s.submit({ key: 'x'.repeat(4097) }),
    (s: Sheet) => s.submit('remove'),
  ]) {
    const s = await openSheet();
    stop(s);
    s.submit({ key: 'too-late' });
    assert.equal(await s.result, null);
    assert.ok(s.sheet.isDestroyed());
  }
});
type Sheet = Awaited<ReturnType<typeof openSheet>>;

test('the window says that it is saving until that has ended', async () => {
  const parent = new BaseWindow();
  const saving = Promise.withResolvers<void>();
  const route = new AbortController();
  const answer = askValKey(parent as never, route.signal, saving.promise);
  const sheet = seen.windows.at(-1);
  assert.ok(sheet instanceof BrowserWindow);
  await new Promise((resolve) => setImmediate(resolve));
  const page = sheet.webContents;
  const from = { sender: page, senderFrame: page.mainFrame };
  page.ipc.emit('key:done', from, { key: 'synthetic-key' });
  assert.equal((await answer)?.toString(), 'synthetic-key');
  assert.equal(sheet.isDestroyed(), false);
  saving.resolve();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(sheet.isDestroyed(), true);
});

test('the pattern of the page takes what the app takes', async () => {
  const { html, submit, result } = await openSheet();
  const pattern = html
    .match(/ pattern="([^"]+)"/)?.[1]
    ?.replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)));
  assert.ok(pattern);
  // As a browser reads it.
  const fits = new RegExp(`^(?:${pattern})$`, 'v');
  for (const key of ['a', 'sk-A1._~+/b==', 'x'.repeat(4096)])
    assert.ok(fits.test(key), key.slice(0, 20));
  for (const key of ['', 'a b', 'khóa', '==', 'a=b', 'x'.repeat(4097)])
    assert.ok(!fits.test(key), key.slice(0, 20));
  submit(null);
  assert.equal(await result, null);
});

test('preload blocks export, shows a wrong entry and sends a key once', () => {
  const listeners = new Map<string, (event: object) => void>();
  const attributes = new Map<string, string>();
  const field = {
    value: 'with space',
    placeholder: '',
    disabled: false,
    checkValidity: () => /^[a-z-]+$/.test(field.value),
    setAttribute: (name: string, value: string) => attributes.set(name, value),
    removeAttribute: (name: string) => attributes.delete(name),
    focus() {},
  };
  const problem = { hidden: true };
  const save = {
    type: 'submit',
    disabled: true,
    textContent: 'Save key',
    dataset: { saving: 'Saving…' },
  };
  const scope = {
    document: {
      querySelector: (which: string) => (which === 'input' ? field : save),
      querySelectorAll: () => [save],
      getElementById: (id: string) => (id === 'problem' ? problem : null),
    },
    addEventListener: (name: string, handle: (event: object) => void) =>
      listeners.set(name, handle),
  };
  Object.assign(globalThis, scope);
  const require = createRequire(import.meta.url);
  const say = (name: string, more: object = {}) => {
    let isBlocked = false;
    const preventDefault = () => {
      isBlocked = true;
    };
    listeners.get(name)?.({ isTrusted: true, preventDefault, ...more });
    return isBlocked;
  };
  try {
    require('../src/preload/server-key.cts');
    for (const name of ['copy', 'cut', 'dragstart', 'drop', 'contextmenu'])
      assert.ok(say(name), name);
    const before = ipcRenderer.sent.length;
    const sent = () => ipcRenderer.sent.slice(before);
    say('input');
    assert.equal(save.disabled, false);
    say('submit', { isTrusted: false });
    assert.equal(problem.hidden, true);
    say('submit');
    assert.deepEqual([problem.hidden, sent()], [false, []]);
    assert.equal(attributes.get('aria-invalid'), 'true');
    // Copied with a line break at its end.
    field.value = ' synthetic-key\n';
    say('input');
    assert.equal(problem.hidden, true);
    say('submit');
    assert.equal(field.value, '');
    assert.deepEqual([field.disabled, save.disabled], [true, true]);
    assert.equal(save.textContent, 'Saving…');
    say('submit');
    say('keydown', { key: 'Escape' });
    assert.deepEqual(sent(), [['key:done', { key: 'synthetic-key' }]]);
  } finally {
    for (const name of Object.keys(scope))
      Reflect.deleteProperty(globalThis, name);
  }
});
