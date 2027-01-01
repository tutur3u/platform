import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import {
  existsSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { UPDATE_RELEASES_URL } from '../src/main/config.ts';
import type { ModeHost } from '../src/main/offline/mode.ts';
import { temporary } from './this-mac-help.ts';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});
const { comes, isOn, isQuiet, set } =
  await import('../src/main/offline/gate.ts');
const { OfflineMode } = await import('../src/main/offline/mode.ts');
const { createLumenService } = await import('../src/main/lumen/service.ts');
const { begins, isUnderWay, mayBegin } =
  await import('../src/main/offline/under-way.ts');
const { PagesClosing } = await import('../src/main/offline/window.ts');
const { createUpdater } = await import('../src/main/updater.ts');

function aMode(t: TestContext) {
  const folder = temporary(t);
  const file = join(folder, 'offline.json');
  const told: string[] = [];
  const host: ModeHost = {
    leave: async () => true,
    busy: () => told.push('busy'),
    changed: () => told.push(`changed ${isOn()}`),
    notSaved: () => told.push('not saved'),
  };
  t.after(() => set(false));
  /** As the app does at each start, which has no gate yet. */
  const start = () => {
    set(false);
    return new OfflineMode(file, host);
  };
  const saved = (): unknown =>
    existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
  return { file, folder, host, saved, start, told };
}

test('it is off until somebody chooses it, and holds through a restart', async (t) => {
  const { file, saved, start, told } = aMode(t);
  const mode = start();
  assert.deepEqual([isOn(), mode.turn, saved()], [false, 0, null]);
  assert.equal(await mode.choose(true), true);
  assert.deepEqual([isOn(), saved()], [true, { on: true, turn: 1 }]);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  // The same choice again is no other one.
  assert.equal(await mode.choose(true), true);
  assert.equal(mode.turn, 1);

  // It holds as soon as it is made, before the app could ask anybody.
  const again = start();
  assert.deepEqual([isOn(), again.turn], [true, 1]);
  assert.equal(await again.choose(false), true);
  assert.deepEqual([isOn(), saved()], [false, { on: false, turn: 2 }]);
  start();
  assert.equal(isOn(), false);
  assert.deepEqual(told, ['changed true', 'changed false']);
});

test('a file that nobody can read counts as on', (t) => {
  const { file, start } = aMode(t);
  for (const text of ['', '{', '{}', '{"on":1,"turn":1}', '{"on":false}']) {
    writeFileSync(file, text);
    start();
    assert.equal(isOn(), true, text);
  }
});

test('whoever stays with a page stays online, and nothing is saved', async (t) => {
  const { host, saved, start, told } = aMode(t);
  const mode = start();
  let answer = (_isDone: boolean) => {};
  host.leave = () =>
    new Promise((resolve) => {
      answer = resolve;
    });
  const asked = mode.choose(true);
  // Until then nothing new may start, although the pages may still save.
  assert.deepEqual([isOn(), isQuiet()], [false, true]);
  assert.equal(await mode.choose(true), false);
  assert.equal(await mode.choose(false), false);
  answer(false);
  assert.equal(await asked, false);
  assert.deepEqual([isOn(), isQuiet(), saved()], [false, false, null]);
  assert.deepEqual(told, ['changed false']);

  host.leave = async () => {
    throw new Error('Nobody knows');
  };
  await assert.rejects(mode.choose(true));
  assert.deepEqual([isOn(), isQuiet()], [false, false]);
});

test('a choice that could not be saved still holds, and the person hears of it', async (t) => {
  const { folder, start, told } = aMode(t);
  const mode = start();
  rmSync(folder, { recursive: true });
  assert.equal(await mode.choose(true), true);
  assert.equal(isOn(), true);
  assert.deepEqual(told, ['changed true', 'not saved']);
});

test('an update that is there after all keeps the mode from coming on', async (t) => {
  const { host, saved, start, told } = aMode(t);
  const mode = start();
  let ended = () => {};
  host.leave = async () => {
    ended = begins();
    return true;
  };
  assert.equal(await mode.choose(true), false);
  assert.deepEqual([isOn(), isQuiet(), saved()], [false, false, null]);
  assert.deepEqual(told, ['busy', 'changed false']);
  ended();
  host.leave = async () => true;
  assert.equal(await mode.choose(true), true);
});

test('Lumen does not start while the mode comes on', async (t) => {
  const { host, start } = aMode(t);
  const mode = start();
  let looks = 0;
  const lumen = createLumenService({
    ...{ folder: temporary(t), engine: '/dev/null/lumen', keychain: false },
    language: 'en',
    ...{ offline: true, ask: async () => 0 },
    isQuiet: isOn,
    mayStart: () => !isQuiet(),
    async refused() {
      looks += 1;
      return 'signature';
    },
  });
  let answer = (_isDone: boolean) => {};
  host.leave = async () => {
    await lumen.close();
    return new Promise((resolve) => {
      answer = resolve;
    });
  };
  const asked = mode.choose(true);
  await new Promise((next) => setTimeout(next, 5));
  assert.deepEqual([isOn(), isQuiet()], [false, true]);
  assert.equal(await lumen.open(), false);
  assert.equal(looks, 0);
  answer(true);
  assert.equal(await asked, true);
  assert.equal(await lumen.open(), false);
  assert.equal(looks, 0);
  // Off again, it tries as before.
  await mode.choose(false);
  await lumen.open();
  assert.equal(looks, 1);
});

test('pages that close have as long again after each answer', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const closing = new PagesClosing();
  const heard: string[] = [];
  const begin = () =>
    closing.begin(
      () => heard.push('late'),
      (isDone) => heard.push(`${isDone}`)
    );
  begin();
  t.mock.timers.tick(2_999);
  closing.again();
  t.mock.timers.tick(2_999);
  assert.deepEqual([closing.isOn, heard], [true, []]);
  t.mock.timers.tick(1);
  assert.deepEqual(heard, ['late']);
  closing.end(true);
  closing.end(false);
  assert.deepEqual([closing.isOn, heard], [false, ['late', 'true']]);
  begin();
  closing.end(false);
  t.mock.timers.tick(10_000);
  assert.deepEqual(heard, ['late', 'true', 'false']);
});

test('the updater of macOS counts until it has an answer, and asks nothing offline', (t) => {
  t.after(() => set(false));
  const backend = Object.assign(new EventEmitter(), {
    asked: 0,
    setFeedURL() {},
    quitAndInstall() {},
    checkForUpdates() {
      backend.asked += 1;
      backend.emit('checking-for-update');
    },
  });
  const updater = createUpdater({
    feedUrl: `${UPDATE_RELEASES_URL}latest/download/update.json`,
    ...{ isPackaged: true, platform: 'darwin', log() {}, unpacked() {} },
    loadBackend: () => backend,
  });
  assert.equal(updater.status, 'enabled');
  for (const answer of ['update-not-available', 'error', 'update-downloaded']) {
    updater.check();
    assert.equal(isUnderWay(), true, answer);
    if (answer === 'update-downloaded') backend.emit('update-available');
    // Another look while one is under way is the same one.
    updater.check();
    assert.equal(isUnderWay(), true, answer);
    backend.emit(answer, new Error('made up'));
    assert.equal(isUnderWay(), false, answer);
  }
  const { asked } = backend;
  set(true);
  assert.equal(mayBegin(), false);
  updater.check();
  assert.equal(backend.asked, asked);
  assert.equal(isUnderWay(), false);
  // The same while it only comes on.
  set(false);
  comes(true);
  t.after(() => comes(false));
  assert.equal(mayBegin(), false);
  updater.check();
  assert.equal(backend.asked, asked);
  // Whoever says twice that it has ended ends no other one.
  const [one, other] = [begins(), begins()];
  one();
  one();
  assert.equal(isUnderWay(), true);
  other();
  assert.equal(isUnderWay(), false);
});
