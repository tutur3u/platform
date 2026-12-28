import assert from 'node:assert/strict';
import {
  chmodSync,
  linkSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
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
const { lookFiles } = await import('../src/main/theme/files.ts');

/** A window that asks something before it closes, as the app's own does. */
const aWindow = () => {
  const window = new FakeWindow();
  window.on('close', (event) => event.preventDefault());
  return window as unknown as BaseWindow;
};
/** The ways in which the app takes its window away. */
const WAYS: [string, (window: BaseWindow) => void][] = [
  ['quit', () => app.emit('before-quit')],
  ['close', (window) => window.close()],
  ['gone', (window) => window.destroy()],
];
/** macOS gives a place, and something else happens before it does. */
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

for (const [way, leave] of WAYS) {
  test(`${way}: a place counts while the app stays`, async () => {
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

    test(`${way}: the planner's export, ${beside}`, async (t) => {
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

    test(`${way}: a theme's export, ${beside}`, async (t) => {
      const folder = temporary(t);
      const path = join(folder, 'Matcha.json');
      if (older) writeFileSync(path, older);
      const window = aWindow();
      answers(t, path, () => leave(window));
      assert.equal(await lookFiles(() => window).save('Matcha', '{}'), false);
      assert.deepEqual(readdirSync(folder), older ? ['Matcha.json'] : []);
      if (older) assert.equal(readFileSync(path, 'utf8'), older);
    });
  }

  test(`${way}: the windows that open a file`, async (t) => {
    const path = join(temporary(t), 'one.vcf');
    writeFileSync(path, 'BEGIN:VCARD\nVERSION:3.0\nFN:Lan\nEND:VCARD\n');
    const { app: opened, asks } = await atHome(t);
    assert.equal(await asks(), false);
    answers(t, path, () => leave(opened.window));
    await opened.desk().importCopy();
    assert.equal(await asks(), false);
    const window = aWindow();
    answers(t, path, () => leave(window));
    assert.equal(await lookFiles(() => window).open(1_000), null);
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
  const theme = join(folder, 'Matcha.json');
  answers(t, theme);
  const files = lookFiles(() => opened.window);
  assert.equal(await files.save('Matcha', '{}'), true);
  assert.equal(await files.open(1_000), '{}');
});

test('an export without a place is told only if the app stays', async (t) => {
  const folder = temporary(t);
  const path = join(folder, 'copy.jsonl');
  const { app: opened, thisMac } = await atHome(t);
  const store = await thisMac.storeToWrite();
  store.add('task', task(store.lists()[0]?.id ?? '', 'Rice'));
  const desk = opened.desk();
  const told = () => seen.boxes.map(({ message }) => message);
  const unsaved = 'The copy was not saved';
  // What is typed is saved before the export, and can't be after it.
  let saves = 0;
  t.mock.method(desk, 'save', async () => ++saves === 1);
  answers(t, path, () => opened.window.close());
  await desk.exportCopy();
  for (let turn = 0; turn < 10; turn++) await tick();
  // The person answers the question about closing with "stay".
  assert.equal(opened.window.isDestroyed(), false);
  assert.equal(told().filter((message) => message === unsaved).length, 1);
  assert.equal(told().at(-1), unsaved);
  assert.deepEqual(readdirSync(folder), []);
  // Once is enough, and "Cancel" in the window needs no words.
  await desk.stayed();
  saves = 0;
  t.mock.method(dialog, 'showSaveDialog', async () => ({
    canceled: true,
    filePath: '',
  }));
  await desk.exportCopy();
  await desk.stayed();
  assert.equal(told().filter((message) => message === unsaved).length, 1);
});

test('it is told as well if a web page keeps the app open', async (t) => {
  const path = join(temporary(t), 'copy.jsonl');
  const { app: opened, page, thisMac } = await openWindow(t);
  const store = await thisMac.storeToWrite();
  store.add('task', task(store.lists()[0]?.id ?? '', 'Rice'));
  const desk = opened.desk();
  await tick();
  page(0).unsaved = true;
  seen.answer = 0;
  answers(t, path, () => opened.window.close());
  await desk.exportCopy();
  for (let turn = 0; turn < 10; turn++) await tick();
  assert.equal(seen.questions, 1);
  assert.equal(page(0).destroyed, false);
  assert.deepEqual(
    seen.boxes.map(({ message }) => message),
    ['The copy was not saved']
  );
});

test('a theme replaces an older file whole or not at all', async (t) => {
  const folder = temporary(t);
  const path = join(folder, 'Matcha.json');
  writeFileSync(path, 'older');
  const files = lookFiles(() => aWindow());
  answers(t, path);
  answers(t, '');
  assert.equal(await files.save('Matcha', '{}'), false);
  answers(t, path);
  chmodSync(folder, 0o500);
  try {
    // The page hears that it failed, and says so.
    await assert.rejects(files.save('Matcha', '{}'));
    assert.equal(readFileSync(path, 'utf8'), 'older');
  } finally {
    // The folder can't be cleared away otherwise.
    chmodSync(folder, 0o700);
  }
  // A second name for the older file shows whether anything is written into it.
  const older = join(temporary(t), 'older.json');
  linkSync(path, older);
  assert.equal(await files.save('Matcha', '{}'), true);
  assert.equal(readFileSync(path, 'utf8'), '{}');
  // A new file took the name, so the older one was never half written.
  assert.equal(readFileSync(older, 'utf8'), 'older');
  assert.deepEqual(readdirSync(folder), ['Matcha.json']);
});

test('only a press empties the trash or deletes everything', async (t) => {
  const { app: opened, thisMac } = await atHome(t);
  const store = await thisMac.storeToWrite();
  const add = (name: string) =>
    store.add('task', task(store.lists()[0]?.id ?? '', name));
  add('Rice');
  store.remove('task', add('Salt').id);
  // Electron gives the button for "cancel" when a box ends without a press.
  let asked = 0;
  let presses = 0;
  const answer = async (_window: unknown, box: { cancelId?: number }) => {
    asked += 1;
    return { response: asked <= presses ? 1 : box.cancelId };
  };
  t.mock.method(dialog, 'showMessageBox', answer);
  const desk = opened.desk();
  const left = () => [
    thisMac.store?.all('task').map(({ name }) => name),
    thisMac.store?.trash().tasks.length,
  ];
  await desk.emptyTrash();
  assert.deepEqual([asked, left()], [1, [['Rice'], 1]]);
  // The first of the two questions is answered with yes.
  asked = 0;
  presses = 1;
  await desk.deleteAll();
  assert.deepEqual([asked, left()], [2, [['Rice'], 1]]);
});
