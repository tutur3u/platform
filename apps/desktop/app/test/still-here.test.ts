import assert from 'node:assert/strict';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import type { BaseWindow } from 'electron';
import {
  app,
  dialog,
  BaseWindow as FakeWindow,
  seen,
} from './fake-electron.ts';
import { task, temporary } from './this-mac-help.ts';
import { openWindow, tick } from './window-help.ts';

const { whileHere } = await import('../src/main/still-here.ts');

/** A window that asks something before it closes, as the app's own does. */
const aWindow = () => {
  const window = new FakeWindow();
  window.on('close', (event) => event.preventDefault());
  return window as unknown as BaseWindow;
};
/** What else can happen. */
const CASES: ((window: BaseWindow) => void)[] = [
  () => app.emit('before-quit'),
  (window) => window.close(),
  (window) => window.destroy(),
];
/** What the file window answers, after `first`. */
const answers = (t: test.TestContext, path: string, first = () => {}) => {
  const answer = { canceled: false, filePath: path, filePaths: [path] };
  const give = async () => {
    first();
    return answer;
  };
  t.mock.method(dialog, 'showSaveDialog', give);
  t.mock.method(dialog, 'showOpenDialog', give);
};

/** The planner's window, with nobody signed in. */
const atHome = async (t: test.TestContext) => {
  const opened = await openWindow(t, null, undefined, null);
  await tick();
  /** Whether a message of the planner is in front, such as before an import. */
  const asks = async () => {
    for (let turn = 0; turn < 10; turn++) await tick();
    return opened
      .own()
      .some(({ url, visible }) => visible && url.endsWith('/message'));
  };
  return { ...opened, asks };
};

for (const [index, leave] of CASES.entries()) {
  const name = `case ${index + 1}`;

  test(`a place counts while the app and its window stay: ${name}`, async () => {
    const window = aWindow();
    const quits = app.listenerCount('before-quit');
    const early = async () => {
      leave(window);
      return 'a place';
    };
    assert.equal(await whileHere(window, early, null), null);
    const other = aWindow();
    // The answer first, and the news right behind it.
    const late = () =>
      new Promise<string>((resolve) => {
        setImmediate(() => {
          resolve('a place');
          setImmediate(leave, other);
        });
      });
    assert.equal(await whileHere(other, late, null), null);
    assert.equal(app.listenerCount('before-quit'), quits);
    assert.equal(other.listenerCount('close'), 1);
  });

  for (const older of [null, 'older']) {
    const beside = older ? 'beside an older file' : 'in an empty folder';

    test(`the planner's export is written only after "Save": ${name}, ${beside}`, async (t) => {
      const folder = temporary(t);
      const path = join(folder, 'copy.jsonl');
      if (older) writeFileSync(path, older);
      const { app: opened, thisMac } = await atHome(t);
      const store = await thisMac.storeToWrite();
      store.add('task', task(store.lists()[0]?.id ?? '', 'Rice'));
      const desk = opened.desk();
      answers(t, path, () => leave(opened.window));
      await desk.exportCopy();
      assert.deepEqual(readdirSync(folder), older ? ['copy.jsonl'] : []);
      if (older) assert.equal(readFileSync(path, 'utf8'), older);
      assert.equal(thisMac.setting('exported_at'), null);
      assert.deepEqual(seen.boxes, []);
    });
  }

  test(`a copy is read only after "Open": ${name}`, async (t) => {
    const path = join(temporary(t), 'copy.jsonl');
    const { app: opened, asks, thisMac } = await atHome(t);
    const store = await thisMac.storeToWrite();
    store.add('task', task(store.lists()[0]?.id ?? '', 'Rice'));
    answers(t, path);
    await opened.desk().exportCopy();
    assert.equal(await asks(), false);
    answers(t, path, () => leave(opened.window));
    await opened.desk().importCopy();
    assert.equal(await asks(), false);
  });
}

test('an app that stays after all saves and reads again', async (t) => {
  const folder = temporary(t);
  const path = join(folder, 'copy.jsonl');
  const { app: opened, asks, thisMac } = await atHome(t);
  const store = await thisMac.storeToWrite();
  store.add('task', task(store.lists()[0]?.id ?? '', 'Rice'));
  const desk = opened.desk();
  answers(t, path, () => app.emit('before-quit'));
  await desk.exportCopy();
  assert.deepEqual(readdirSync(folder), []);
  answers(t, path);
  await desk.exportCopy();
  assert.deepEqual(readdirSync(folder), ['copy.jsonl']);
  assert.ok(Number(thisMac.setting('exported_at')) > 0);
  await desk.importCopy();
  assert.equal(await asks(), true);
});
