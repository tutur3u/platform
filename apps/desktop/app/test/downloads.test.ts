import assert from 'node:assert/strict';
import fs, {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { allGone, FakeDownload } from './download-help.ts';
import { app, BaseWindow, dialog, seen } from './fake-electron.ts';
import { temporary } from './this-mac-help.ts';
import './window-help.ts';

const { clearDownloads, saveDownload } =
  await import('../src/main/downloads.ts');

/** The person's folder, and a place in it as the answer of the save window. */
function places(t: test.TestContext, older: string | null = null) {
  const kept = temporary(t);
  const folder = temporary(t);
  const path = join(folder, 'report.csv');
  if (older) writeFileSync(path, older);
  t.mock.method(app, 'getPath', (name?: string) =>
    name === 'downloads' ? folder : kept
  );
  seen.boxes = [];
  const answers = (first = () => {}, canceled = false) =>
    t.mock.method(dialog, 'showSaveDialog', async () => {
      first();
      return { canceled, filePath: canceled ? '' : path };
    });
  const isAsBefore = () => {
    assert.deepEqual(readdirSync(folder), older ? ['report.csv'] : []);
    if (older) assert.equal(readFileSync(path, 'utf8'), older);
  };
  return { answers, folder, isAsBefore, kept, path };
}

/** The app's only window. One that `stays` asks something before it closes. */
function aWindow(t: test.TestContext, stays = false) {
  for (const window of seen.windows) window.destroy();
  const window = new BaseWindow();
  if (stays) window.on('close', (event) => event.preventDefault());
  t.after(() => window.destroy());
  return window;
}

/** What else can happen, and whether the window stays after all. */
const CASES: [boolean, (window: BaseWindow) => void][] = [
  [false, () => void app.emit('before-quit')],
  [true, () => void app.emit('before-quit')],
  [false, (window) => window.close()],
  [true, (window) => window.close()],
  [false, (window) => window.destroy()],
];
const told = () => seen.boxes.map(({ message }) => message);
const NOT_SAVED = 'The file wasn’t saved';

for (const [index, [stays, happen]] of CASES.entries())
  for (const older of [null, 'older'])
    for (const isThere of [true, false])
      test(`a file is written only after "Save": case ${index + 1}, ${older ?? 'no'} file, ${isThere ? 'all' : 'part'} of it there`, async (t) => {
        const { answers, isAsBefore, kept } = places(t, older);
        const window = aWindow(t, stays);
        answers(() => happen(window));
        const download = new FakeDownload();
        saveDownload(download.event, download.item);
        if (isThere) download.finish();
        await allGone(kept);
        isAsBefore();
        assert.equal(download.state, isThere ? 'completed' : 'cancelled');
        assert.deepEqual(told(), []);
      });

for (const [index, [stays, happen]] of CASES.entries())
  test(`a place counts until all of the file is there: case ${index + 1}`, async (t) => {
    const { answers, isAsBefore, kept } = places(t, 'older');
    const window = aWindow(t, stays);
    answers();
    const download = new FakeDownload();
    saveDownload(download.event, download.item);
    await sleep(20);
    happen(window);
    download.finish();
    await allGone(kept);
    isAsBefore();
    assert.deepEqual(told(), window.isDestroyed() ? [] : [NOT_SAVED]);
  });

test('a download goes where the person chose, once all of it is there', async (t) => {
  const { answers, folder, isAsBefore, kept, path } = places(t, 'older');
  const window = aWindow(t);
  const asked = answers();
  const events = ['before-quit', 'quit'];
  const before = events.map((name) => app.listenerCount(name));
  const download = new FakeDownload();
  saveDownload(download.event, download.item);
  assert.equal(dirname(dirname(dirname(download.path))), kept);
  if (process.platform !== 'win32')
    assert.equal(statSync(dirname(download.path)).mode & 0o777, 0o700);
  await sleep(20);
  isAsBefore();
  const [given] = asked.mock.calls as unknown as { arguments: unknown[] }[];
  assert.equal(given?.arguments[0], window);
  assert.deepEqual(given?.arguments[1], { defaultPath: path });
  download.finish();
  await allGone(kept);
  assert.deepEqual(readdirSync(folder), ['report.csv']);
  assert.equal(readFileSync(path, 'utf8'), 'new');
  assert.equal(download.stopped, false);
  assert.deepEqual(
    events.map((name) => app.listenerCount(name)),
    before
  );
  assert.deepEqual(told(), []);
});

test('"Cancel" and a download that breaks off leave everything as it was', async (t) => {
  const { answers, isAsBefore, kept } = places(t, 'older');
  aWindow(t);
  answers(() => {}, true);
  const refused = new FakeDownload();
  saveDownload(refused.event, refused.item);
  await allGone(kept);
  assert.equal(refused.state, 'cancelled');
  isAsBefore();
  assert.deepEqual(told(), []);
  answers();
  const broken = new FakeDownload();
  saveDownload(broken.event, broken.item);
  broken.fail();
  await allGone(kept);
  isAsBefore();
  assert.deepEqual(told(), [NOT_SAVED]);
});

test('a download that loses its connection ends, unless it goes on by itself', async (t) => {
  const { answers, isAsBefore, kept, path } = places(t, 'older');
  aWindow(t);
  // Before "Save".
  const early = new FakeDownload();
  answers(() => early.drop());
  saveDownload(early.event, early.item);
  await allGone(kept);
  assert.equal(early.state, 'cancelled');
  assert.deepEqual(told(), [NOT_SAVED]);
  // And after it.
  answers();
  const late = new FakeDownload();
  saveDownload(late.event, late.item);
  await sleep(20);
  late.drop();
  await allGone(kept);
  isAsBefore();
  assert.deepEqual(told(), [NOT_SAVED, NOT_SAVED]);
  const again = new FakeDownload();
  saveDownload(again.event, again.item);
  await sleep(20);
  again.drop(true);
  assert.equal(again.state, 'progressing');
  again.finish();
  await allGone(kept);
  assert.equal(readFileSync(path, 'utf8'), 'new');
  assert.equal(told().length, 2);
});

/** Another disk refuses to take a file by a new name only. */
function anotherDisk(t: test.TestContext) {
  const rename = fs.renameSync;
  const moves = t.mock.method(fs, 'renameSync', (from: string, to: string) => {
    if (from.endsWith('.partial')) return rename(from, to);
    throw Object.assign(new Error('Another disk'), { code: 'EXDEV' });
  });
  syncBuiltinESMExports();
  t.after(() => {
    moves.mock.restore();
    syncBuiltinESMExports();
  });
  return moves.mock;
}

test(
  'another disk gets the whole file under its name at the end',
  {
    skip: process.platform === 'win32',
  },
  async (t) => {
    const { answers, folder, kept, path } = places(t, 'older');
    const moves = anotherDisk(t);
    aWindow(t);
    answers();
    const download = new FakeDownload();
    saveDownload(download.event, download.item);
    download.finish();
    await allGone(kept);
    assert.equal(moves.callCount(), 2);
    assert.deepEqual(readdirSync(folder), ['report.csv']);
    assert.equal(readFileSync(path, 'utf8'), 'new');
    assert.deepEqual(told(), []);
  }
);

test('a place that takes no file says so', async (t) => {
  const { folder, isAsBefore, kept } = places(t, 'older');
  t.mock.method(console, 'warn', () => {});
  aWindow(t);
  const filePath = join(folder, 'missing', 'report.csv');
  t.mock.method(dialog, 'showSaveDialog', async () => ({ filePath }));
  const near = new FakeDownload();
  saveDownload(near.event, near.item);
  near.finish();
  await allGone(kept);
  anotherDisk(t);
  const far = new FakeDownload();
  saveDownload(far.event, far.item);
  far.finish();
  await allGone(kept);
  isAsBefore();
  assert.deepEqual(told(), [NOT_SAVED, NOT_SAVED]);
});

test('nothing private stays when the app ends, nor after the next start', async (t) => {
  const { kept } = places(t);
  aWindow(t);
  t.mock.method(dialog, 'showSaveDialog', () => new Promise(() => {}));
  const download = new FakeDownload();
  saveDownload(download.event, download.item);
  writeFileSync(download.path, 'part');
  app.emit('quit');
  assert.equal(existsSync(dirname(download.path)), false);
  mkdirSync(dirname(download.path), { recursive: true });
  writeFileSync(download.path, 'part');
  clearDownloads();
  assert.deepEqual(readdirSync(kept), []);
  clearDownloads();
});

test('without a window or a private folder, nothing is downloaded', async (t) => {
  const { answers, kept } = places(t);
  const asked = answers();
  t.mock.method(console, 'warn', () => {});
  aWindow(t).destroy();
  const first = new FakeDownload();
  saveDownload(first.event, first.item);
  aWindow(t);
  const file = join(kept, 'file');
  writeFileSync(file, '');
  t.mock.method(app, 'getPath', () => file);
  const second = new FakeDownload();
  saveDownload(second.event, second.item);
  assert.deepEqual([first.stopped, second.stopped], [true, true]);
  assert.equal(asked.mock.callCount(), 0);
});
