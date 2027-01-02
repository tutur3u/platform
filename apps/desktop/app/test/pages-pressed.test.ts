import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import test from 'node:test';
import { ipcRenderer, contextBridge } from './fake-electron.ts';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});

class FakeElement {
  isConnected = true;
  isVisible = true;
  isDisabled = false;
  isInert = false;
  isControl = true;
  closest(selector: string) {
    if (selector.includes('[inert]')) return this.isInert ? this : null;
    return this.isControl && selector.includes('a[href]') ? this : null;
  }
  matches(selector: string) {
    assert.equal(selector, ':disabled');
    return this.isDisabled;
  }
  checkVisibility() {
    return this.isVisible;
  }
}

/** The preload of the pages, as it runs before any script of a page. */
function aPage() {
  const heard: Record<string, ((event: object) => void)[]> = {};
  const navigator = { userActivation: { isActive: true } };
  const file = new URL('../src/preload/pages.cts', import.meta.url);
  const code = stripTypeScriptTypes(readFileSync(file, 'utf8')).replace(
    /^import .*'electron';/m,
    ''
  );
  assert.ok(!/^import /m.test(code), 'a sandboxed preload imports nothing');
  new Function(
    ...['contextBridge', 'ipcRenderer', 'process', 'addEventListener'],
    ...['navigator', 'Element', code]
  )(
    contextBridge,
    ipcRenderer,
    { isMainFrame: true },
    (name: string, run: (event: object) => void, isFirst: boolean) => {
      if (isFirst) (heard[name] ??= []).push(run);
    },
    navigator,
    FakeElement
  );
  const before = ipcRenderer.sent.length;
  const event = (name: string, on: object, more: object = {}) => {
    const one = {
      ...{ isTrusted: true, detail: 0, timeStamp: 1_000, target: null },
      composedPath: () => [on],
      ...more,
    };
    for (const run of heard[name] ?? []) run(one);
  };
  const reports = () =>
    ipcRenderer.sent
      .slice(before)
      .filter(([channel]) => channel === 'pages:pressed').length;
  return { event, navigator, reports };
}

test('a press of VoiceOver is reported once', () => {
  const { event, reports } = aPage();
  const button = new FakeElement();
  event('mousedown', button);
  assert.equal(reports(), 0);
  event('click', button, { detail: 1, timeStamp: 1_100 });
  assert.equal(reports(), 1);
  event('click', button, { detail: 1, timeStamp: 1_100 });
  assert.equal(reports(), 1);
});

test('a real mouse, a key and a script are never reported', () => {
  const { event, navigator, reports } = aPage();
  const button = new FakeElement();
  const other = new FakeElement();
  const press = (down: object, click: object = {}) => {
    event('mousedown', button, down);
    event('click', button, { detail: 1, ...click });
  };
  press({ detail: 1 });
  press({ detail: 2 }, { detail: 2 });
  press({ isTrusted: false });
  press({}, { isTrusted: false });
  press({}, { timeStamp: 1_101 });
  // Return and Space: a click without any `mousedown`.
  event('click', button);
  event('mousedown', button);
  event('click', other);
  event('click', button);
  // Another one in between, real or made by a script.
  for (const more of [{ detail: 1 }, { isTrusted: false }]) {
    event('mousedown', button);
    event('mousedown', other, more);
    event('click', button, { detail: 1 });
  }
  navigator.userActivation.isActive = false;
  press({});
  assert.equal(reports(), 0);
});

test('what nobody can press is not reported', () => {
  const { event, reports } = aPage();
  const press = (more: Partial<FakeElement>) => {
    const one = Object.assign(new FakeElement(), more);
    event('mousedown', one);
    event('click', one, { detail: 1 });
  };
  press({ isConnected: false });
  press({ isVisible: false });
  press({ isDisabled: true });
  press({ isInert: true });
  press({ isControl: false });
  assert.equal(reports(), 0);
  press({});
  assert.equal(reports(), 1);
});

test('each name that a reported press may start is a call of the app', async () => {
  const { REPORTED } = await import('../src/main/pages/reported.ts');
  const folder = new URL('../src/', import.meta.url);
  const calls = readdirSync(folder, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.ts') && !/\/press|reported/.test(name))
    .map((name) => readFileSync(new URL(name, folder), 'utf8'))
    .join('\n');
  const missing = Object.keys(REPORTED).filter(
    (name) => !calls.includes(`'${name}'`)
  );
  assert.deepEqual(missing, []);
});

test('a name that is not listed needs a mouse or a key', async () => {
  const { wayFor } = await import('../src/main/pages/reported.ts');
  for (const name of [
    ...['chat.skills', 'skills.set', 'dictation.download', 'dictation.remove'],
    ...['localModels.delete', 'localModels.download', 'keys.replace'],
    ...['constructor', 'toString', ''],
  ])
    assert.equal(wayFor(name), null, name);
});
