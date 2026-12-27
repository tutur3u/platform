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
    page.ipc.emit('val-key:done', { sender: page, senderFrame }, value);
  const html = decodeURIComponent(page.getURL().split(',')[1] ?? '');
  return { parent, route, sheet, page, result, submit, html };
}

test('only the isolated Val sheet submits once to main', async () => {
  const { page, sheet, parent, result, submit, html } = await openSheet();
  assert.match(String(page.preferences.partition), /^val-key-/);
  assert.match(String(page.preferences.preload), /\/val-key\.cjs$/);
  assert.equal(page.preferences.sandbox, true);
  assert.equal(page.preferences.contextIsolation, true);
  assert.equal(page.preferences.nodeIntegration, false);
  assert.equal(page.preferences.devTools, false);
  assert.equal(html.match(/<input/g)?.length, 1);
  assert.match(html, /type="password".*autocomplete="off"/);
  assert.match(html, /default-src 'none'/);
  assert.match(html, /protected by macOS Keychain/);
  assert.doesNotMatch(html, /<script|synthetic-key/);
  assert.ok(started.request);
  started.request({ url: 'https://example.invalid/' }, (decision) =>
    assert.deepEqual(decision, { cancel: true })
  );
  submit('synthetic-key');
  assert.equal(submit('ignored'), false);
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
    assert.match(a.html, /được macOS Keychain bảo vệ/);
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
    (s: Sheet) => s.submit('synthetic-key', { ...s.page.mainFrame }),
    (s: Sheet) => s.submit('contains spaces'),
    (s: Sheet) => s.submit('x'.repeat(4097)),
  ]) {
    const s = await openSheet();
    stop(s);
    s.submit('too-late');
    assert.equal(await s.result, null);
    assert.ok(s.sheet.isDestroyed());
  }
});
type Sheet = Awaited<ReturnType<typeof openSheet>>;

test('preload blocks export and clears the field before sending once', () => {
  const listeners = new Map<string, (event: object) => void>();
  const field = { value: 'synthetic-key', checkValidity: () => true };
  const scope = {
    document: { querySelector: () => field },
    addEventListener: (name: string, handle: (event: object) => void) =>
      listeners.set(name, handle),
  };
  Object.assign(globalThis, scope);
  const require = createRequire(import.meta.url);
  try {
    require('../src/preload/val-key.cts');
    for (const name of ['copy', 'cut', 'dragstart', 'drop', 'contextmenu']) {
      let blocked = false;
      listeners.get(name)?.({
        preventDefault() {
          blocked = true;
        },
      });
      assert.ok(blocked);
    }
    const submit = listeners.get('submit');
    assert.ok(submit);
    const before = ipcRenderer.sent.length;
    submit({ isTrusted: false, preventDefault() {} });
    assert.equal(ipcRenderer.sent.length, before);
    submit({ isTrusted: true, preventDefault() {} });
    assert.equal(field.value, '');
    submit({ isTrusted: true, preventDefault() {} });
    assert.deepEqual(ipcRenderer.sent.slice(before), [
      ['val-key:done', 'synthetic-key'],
    ]);
  } finally {
    for (const name of Object.keys(scope))
      Reflect.deleteProperty(globalThis, name);
  }
});
