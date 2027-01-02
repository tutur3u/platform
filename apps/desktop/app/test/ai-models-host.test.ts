import { nativeContract } from '../src/main/engine/contract.ts';
import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import type { BaseWindow } from 'electron';
import { ChatModel } from '../src/main/ai-models/chat-model.ts';
import { KeptKeys } from '../src/main/ai-models/kept-keys.ts';
import { AI_KEYS_HERE } from '../src/main/key-window/key-apps.ts';
import { AppLock } from '../src/main/lock/app-lock.ts';
import { isLocked, setLocked } from '../src/main/lock/state.ts';
import {
  BrowserWindow,
  BaseWindow as FakeWindow,
  seen,
} from './fake-electron.ts';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});
const { aiModels, aiModelsHost, chatModelIn } =
  await import('../src/main/ai-models/host.ts');

const KEY = { service: 'OpenAI', works: false };
const DONE = Promise.resolve();
const REMOVAL = {
  ...{ service: 'OpenAI', label: 'Shop', isUsed: true },
  others: ['', 'Shop'],
};
const TYPED = { key: 'fixture!1' };
const SESSION = {
  origin: 'http://127.0.0.1:1',
  secret: 'an-invented-engine-secret',
  version: '0.7.0',
  contract: nativeContract as unknown,
};

function start(t: TestContext, hasKeys?: boolean) {
  const folder = mkdtempSync(join(tmpdir(), 'ai-models-'));
  const lumen = {
    session: null as typeof SESSION | null,
    maySend: async () => true,
    maySendKey: async () => true,
    async open() {
      lumen.session = SESSION;
      return true;
    },
  };
  const state = { lumen: lumen as typeof lumen | null, hasWindow: true };
  const window = new FakeWindow() as unknown as BaseWindow;
  const host = aiModelsHost({
    lumen: () => state.lumen,
    window: () => (state.hasWindow ? window : null),
    lumenFolder: folder,
    language: () => 'en',
    chat: chatModelIn(folder),
    kept: new KeptKeys(join(folder, 'key-list.json')),
    changed() {},
    ...(hasKeys !== undefined && { hasKeys }),
  });
  t.after(() => {
    setLocked(false);
    seen.button = 0;
    rmSync(folder, { recursive: true, force: true });
  });
  return { folder, host, lumen, state };
}
const drawn = () => new Promise((resolve) => setImmediate(resolve));
const sheet = () => {
  const window = seen.windows.at(-1);
  assert.ok(window instanceof BrowserWindow);
  return window;
};

test('without Lumen every answer about a key is a no', async (t) => {
  const { host, lumen, state } = start(t, true);
  assert.equal(host.engine(), null);
  assert.equal(await host.start(), true);
  assert.equal(host.engine(), SESSION);
  assert.equal(await host.maySendKey(), true);
  lumen.maySendKey = async () => false;
  assert.equal(await host.maySendKey(), false);
  assert.equal(await host.maySend(), true);
  state.lumen = null;
  assert.equal(await host.maySend(), false);
  assert.equal(await host.maySendKey(), false);
  assert.equal(await host.start(), false);
});

test('a key goes to the keychain only where no file for keys is', (t) => {
  const { folder, host } = start(t, true);
  const data = join(folder, 'data');
  assert.equal(host.keyPlace(), null);
  mkdirSync(data);
  assert.equal(host.keyPlace(), 'keychain');
  writeFileSync(join(data, 'secrets.json'), '');
  assert.equal(host.keyPlace(), 'file');
  // Nobody can look into this one, so nobody can say that no file is there.
  rmSync(data, { recursive: true });
  writeFileSync(data, '');
  assert.equal(host.keyPlace(), null);
});

test('an app without the switch saves no keys', (t) => {
  const { folder, host } = start(t, false);
  mkdirSync(join(folder, 'data'));
  assert.equal(host.hasKeys, false);
  assert.equal(host.keyPlace(), null);
  assert.equal(start(t).host.hasKeys, AI_KEYS_HERE);
});

test('the key comes only from its own window, and that has no way to remove one', async (t) => {
  const { host } = start(t, true);
  const asked = host.askKey(KEY, DONE);
  const { webContents: page } = sheet();
  const { sandbox, contextIsolation, nodeIntegration, devTools } =
    page.preferences;
  assert.deepEqual(
    [sandbox, contextIsolation, nodeIntegration, devTools],
    [true, true, false, false]
  );
  await drawn();
  const from = { sender: page, senderFrame: page.mainFrame };
  page.ipc.emit('key:done', from, TYPED);
  assert.deepEqual(await asked, TYPED);
  // Another frame, a key that is none and a removal end it with nothing.
  for (const [isMine, value] of [
    [false, TYPED],
    [true, { key: 'a b' }],
    [true, 'remove'],
  ] as const) {
    const again = host.askKey(KEY, DONE);
    const { webContents: next } = sheet();
    await drawn();
    const senderFrame = isMine ? next.mainFrame : {};
    next.ipc.emit('key:done', { sender: next, senderFrame }, value);
    assert.equal(await again, null);
  }
});

test('the lock closes the window with the key, and none opens over it', async (t) => {
  const { host } = start(t, true);
  const turn = host.lockTurn();
  const asked = host.askKey(KEY, DONE);
  const window = sheet();
  setLocked(true);
  assert.equal(window.destroyed, true);
  assert.equal(await asked, null);
  assert.notEqual(host.lockTurn(), turn);
  const before = [seen.windows.length, seen.boxes.length];
  assert.equal(await host.askKey(KEY, DONE), null);
  assert.equal(await host.askRemoval(REMOVAL), false);
  assert.deepEqual([seen.windows.length, seen.boxes.length], before);
});

test('each way to lock the app closes the window with the key', async (t) => {
  const { host } = start(t, true);
  const mac = { now: 0, idle: 0, active: true };
  const lock = new AppLock(
    { on: true, after: 5, offered: true },
    {
      prove: async () => true,
      now: () => mac.now,
      idleSeconds: () => mac.idle,
      isInCall: () => false,
      isInFront: () => mac.active,
      isActive: () => mac.active,
      save() {},
    }
  );
  const ways: Record<string, () => void> = {
    'the menu': () => lock.lock('asked'),
    'sleep, the screen lock or another person': () => lock.lock('asleep'),
    'nobody there': () => {
      mac.idle = 5 * 60;
      lock.look();
    },
    'another app in front': () => {
      mac.active = false;
      lock.left();
      mac.now += 5 * 60_000;
      lock.look();
    },
    'a box that held up the app': () => lock.held(5 * 60_000),
  };
  for (const [name, way] of Object.entries(ways)) {
    Object.assign(mac, { idle: 0, active: true });
    await lock.unlock();
    lock.came();
    assert.equal(isLocked(), false, name);
    const asked = host.askKey(KEY, DONE);
    const window = sheet();
    assert.equal(window.destroyed, false, name);
    way();
    assert.equal(isLocked(), true, name);
    assert.equal(window.destroyed, true, name);
    assert.equal(await asked, null, name);
  }
});

test('only the first button removes a key, and without a window nobody does', async (t) => {
  const { host, state } = start(t, true);
  seen.button = 0;
  assert.equal(await host.askRemoval(REMOVAL), true);
  seen.button = 1;
  assert.equal(await host.askRemoval(REMOVAL), false);
  seen.button = 0;
  state.hasWindow = false;
  assert.equal(await host.askRemoval(REMOVAL), false);
  assert.equal(await host.askKey(KEY, DONE), null);
});

test('the kept list of keys has names alone, and a damaged one says nothing', (t) => {
  const { folder } = start(t, true);
  const path = join(folder, 'key-list.json');
  const provider = {
    ...({ provider: 'openai', label: 'OpenAI' } as const),
    ...{ active: 'default', refused: false },
    keys: [{ id: 'default', label: '', state: 'saved' as const }],
  };
  const list = new KeptKeys(path);
  assert.deepEqual(list.read('keychain').providers, []);
  list.write({ keys: 'keychain', providers: [provider] });
  assert.equal(statSync(path).mode & 0o777, 0o600);
  const again = new KeptKeys(path).read('keychain');
  assert.deepEqual([again.waiting, again.providers], [true, [provider]]);
  // More than names is never written, and never believed.
  const more = { ...provider, key: ['an', 'invented', 'key'].join('-') };
  list.write({ keys: 'keychain', providers: [more] });
  assert.ok(!readFileSync(path, 'utf8').includes('an-invented-key'));
  writeFileSync(path, JSON.stringify({ keys: 'keychain', providers: [more] }));
  assert.deepEqual(new KeptKeys(path).read('keychain').providers, []);
  assert.equal(new KeptKeys(path).read('never').keys, 'never');
});

test('the choice for Chat is two names in a file, and nothing else', (t) => {
  // As on most Macs. A stricter one would hide that others can read the file.
  const before = process.umask(0o022);
  t.after(() => process.umask(before));
  const { folder } = start(t, true);
  const path = join(folder, 'chat-model.json');
  const chosen = { provider: 'openai', model: 'large' };
  const chat = new ChatModel(path);
  assert.equal(chat.chosen, null);
  chat.choose(chosen);
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), chosen);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.deepEqual(new ChatModel(path).chosen, chosen);
  assert.deepEqual(readdirSync(folder), ['chat-model.json']);
  // More than the two names can't be kept, and the last choice stays.
  const more = { ...chosen, place: 'device' };
  assert.throws(() => chat.choose(more));
  assert.deepEqual(chat.chosen, chosen);
  chat.choose(null);
  assert.deepEqual(readdirSync(folder), []);
  assert.equal(new ChatModel(path).chosen, null);
});

test('the app gives what it has now, not what it had at the start', async (t) => {
  const { folder, lumen } = start(t);
  const now = { lumen: null as typeof lumen | null, appWindow: null };
  let looked = 0;
  const { preferred, tables } = aiModels(folder, () => {
    looked += 1;
    return { ...now, tellPages() {} };
  });
  assert.equal(preferred(), null);
  assert.equal(looked, 0);
  const offline = { ok: true, value: { code: 'offline' } };
  const state = () =>
    tables[0]?.run('models.state', {}, () => true, {} as never);
  assert.deepEqual(await state(), offline);
  let opened = 0;
  lumen.open = async () => {
    opened += 1;
    return false;
  };
  now.lumen = lumen;
  // Settings reads must observe the current session without starting Lumen.
  assert.deepEqual(await state(), offline);
  assert.equal(opened, 0);
  lumen.session = { ...SESSION, contract: null };
  assert.deepEqual(await state(), {
    ok: true,
    value: { code: 'other_version' },
  });
  lumen.session = null;
  assert.deepEqual(await state(), offline);
  assert.equal(opened, 0);
});

test('a damaged or unknown file is no choice', (t) => {
  const { folder } = start(t, true);
  const path = join(folder, 'chat-model.json');
  for (const text of [
    ...['', '{', 'null', '[]', '"openai"', '{"provider":"openai"}'],
    '{"provider":"openai","model":"large","place":"device"}',
    '{"provider":"../x","model":"large"}',
    '{"provider":"openai","model":5}',
  ]) {
    writeFileSync(path, text);
    assert.equal(new ChatModel(path).chosen, null, text);
  }
});
