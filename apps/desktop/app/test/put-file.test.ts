import assert from 'node:assert/strict';
import child from 'node:child_process';
import fs, {
  copyFileSync,
  existsSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  allGone,
  anotherDisk,
  FakeDownload,
  standIn,
} from './download-help.ts';
import { app, BaseWindow, dialog, seen } from './fake-electron.ts';
import { temporary } from './this-mac-help.ts';
import './window-help.ts';

const { setLocked } = await import('../src/main/lock/state.ts');
const { saveDownload } = await import('../src/main/downloads.ts');
const NOT_SAVED = 'The file wasn’t saved';
const ANOTHER = 'There’s now a different file at the place you chose.';
const told = () => seen.boxes.map(({ message }) => message);

type Question = { defaultPath: string; message?: string };
type Answer = { canceled: boolean; filePath: string };

/** The save window gives these answers in turn. Null is "Cancel". */
function saving(t: TestContext, ...answers: (string | null)[]) {
  for (const window of seen.windows) window.destroy();
  const window = new BaseWindow();
  t.after(() => window.destroy());
  const kept = temporary(t);
  const folder = temporary(t);
  const path = join(folder, 'report.csv');
  t.mock.method(app, 'getPath', (name?: string) =>
    name === 'downloads' ? folder : kept
  );
  seen.boxes = [];
  const asked: Question[] = [];
  const last = { answers: () => Promise.reject<Answer>(new Error('Too many')) };
  t.mock.method(dialog, 'showSaveDialog', (_window: unknown, how: Question) => {
    asked.push(how);
    const name = answers.shift();
    if (name === undefined) return last.answers();
    return Promise.resolve({
      canceled: name === null,
      filePath: name === null ? '' : join(folder, name),
    });
  });
  const begin = () => {
    const download = new FakeDownload();
    saveDownload(download.event, download.item);
    return download;
  };
  const end = async (download: FakeDownload, text: string) => {
    download.finish();
    writeFileSync(download.path, text);
    await sleep(40);
  };
  /** Every file in the person's folder, with what is in it. */
  const files = () =>
    Object.fromEntries(
      readdirSync(folder).map((name) => [
        name,
        readFileSync(join(folder, name), 'utf8'),
      ])
    );
  return { asked, begin, end, files, folder, kept, last, path, window };
}

/** Waits until a file with this text has its name. */
async function isAt(path: string, text: string): Promise<void> {
  for (let turn = 0; turn < 400; turn += 1) {
    if (existsSync(path) && readFileSync(path, 'utf8') === text) return;
    await sleep(5);
  }
  assert.fail(`${path} never came`);
}

const DISKS: [string, (t: TestContext) => unknown][] = [
  ['the same disk', () => {}],
  ['another disk', anotherDisk],
];
const onMac = { skip: process.platform === 'win32' };

for (const [disk, use] of DISKS) {
  for (const older of [null, 'older'])
    for (const order of [
      [0, 1],
      [1, 0],
    ])
      test(
        `${disk}: two downloads for one place, ${older ?? 'no'} file, ${order[0] ? 'second' : 'first'} ends first`,
        onMac,
        async (t) => {
          const { asked, begin, end, files, kept, path } = saving(
            t,
            'report.csv',
            'report.csv',
            'report 2.csv'
          );
          if (older) writeFileSync(path, older);
          use(t);
          const both = [begin(), begin()];
          await sleep(20);
          for (const which of order) {
            const download = both[which];
            assert.ok(download);
            const text = `download ${which}`;
            await end(download, text);
            // A copy to another disk takes as long as it takes.
            if (which === order[0]) await isAt(path, text);
          }
          await allGone(kept);
          assert.deepEqual(files(), {
            'report.csv': `download ${order[0]}`,
            'report 2.csv': `download ${order[1]}`,
          });
          assert.equal(asked.length, 3);
          assert.equal(asked[2]?.defaultPath, path);
          assert.ok(asked[2]?.message?.startsWith(ANOTHER));
          assert.deepEqual(told(), []);
        }
      );

  test(
    `${disk}: a file of another program stays after "Cancel"`,
    onMac,
    async (t) => {
      const { asked, begin, end, files, kept, path } = saving(
        t,
        'report.csv',
        null
      );
      use(t);
      const download = begin();
      await sleep(20);
      writeFileSync(path, 'of another program');
      await end(download, 'new');
      await allGone(kept);
      assert.deepEqual(files(), { 'report.csv': 'of another program' });
      assert.equal(asked.length, 2);
      assert.deepEqual(told(), [NOT_SAVED]);
    }
  );

  test(
    `${disk}: an older file that changed is replaced only after another "Save"`,
    onMac,
    async (t) => {
      const { asked, begin, end, files, kept, path } = saving(
        t,
        'report.csv',
        'report.csv'
      );
      writeFileSync(path, 'older');
      use(t);
      const download = begin();
      await sleep(20);
      writeFileSync(path, 'changed');
      await end(download, 'new');
      await allGone(kept);
      assert.deepEqual(files(), { 'report.csv': 'new' });
      assert.equal(asked.length, 2);
      assert.deepEqual(told(), []);
    }
  );

  test(
    `${disk}: an older file that is gone needs no question`,
    onMac,
    async (t) => {
      const { asked, begin, end, files, kept, path } = saving(t, 'report.csv');
      writeFileSync(path, 'older');
      use(t);
      const download = begin();
      await sleep(20);
      rmSync(path);
      await end(download, 'new');
      await allGone(kept);
      assert.deepEqual(files(), { 'report.csv': 'new' });
      assert.equal(asked.length, 1);
    }
  );

  for (const how of ['quits', 'closes', 'never answers'])
    test(
      `${disk}: the other file stays if the person ${how} when asked again`,
      onMac,
      async (t) => {
        const { begin, end, files, folder, kept, last, path, window } = saving(
          t,
          'report.csv'
        );
        use(t);
        last.answers = async () => {
          if (how === 'never answers') return new Promise(() => {});
          if (how === 'quits') app.emit('before-quit');
          else window.close();
          return { canceled: false, filePath: join(folder, 'late.csv') };
        };
        const download = begin();
        await sleep(20);
        writeFileSync(path, 'of another program');
        await end(download, 'new');
        if (how === 'never answers') app.emit('quit');
        await allGone(kept);
        assert.deepEqual(files(), { 'report.csv': 'of another program' });
        assert.deepEqual(told(), how === 'quits' ? [NOT_SAVED] : []);
      }
    );
}

for (const when of ['before', 'during'])
  for (const opensAtOnce of [true, false])
    test(`a lock ${when} the second question leaves the other file: ${opensAtOnce ? 'open again at once' : 'locked for longer'}`, async (t) => {
      const { asked, begin, end, files, kept, last, path } = saving(
        t,
        'report.csv'
      );
      t.after(() => setLocked(false));
      const lock = () => {
        setLocked(true);
        if (opensAtOnce) setLocked(false);
      };
      last.answers = async () => {
        if (when === 'during') lock();
        return { canceled: false, filePath: path };
      };
      const download = begin();
      await sleep(20);
      if (when === 'before') lock();
      writeFileSync(path, 'of another program');
      await end(download, 'new');
      await allGone(kept);
      // Who has unlocked the app since the first question may ask and answer.
      const isAskedAgain = when === 'before' && opensAtOnce;
      assert.deepEqual(files(), {
        'report.csv': isAskedAgain ? 'new' : 'of another program',
      });
      assert.equal(asked.length, when === 'during' || isAskedAgain ? 2 : 1);
      // The message never stands over the locked window.
      assert.deepEqual(told(), opensAtOnce && !isAskedAgain ? [NOT_SAVED] : []);
      setLocked(false);
      await sleep(20);
      assert.deepEqual(told(), isAskedAgain ? [] : [NOT_SAVED]);
    });

const fault = (code: string) => Object.assign(new Error(code), { code });

test('a file that comes in the last moment stays', async (t) => {
  const { asked, begin, end, files, kept, path } = saving(
    t,
    'report.csv',
    'report 2.csv',
    'report 3.csv'
  );
  const { linkSync } = fs;
  const names = [path, path.replace('report', 'report 2')];
  t.mock.method(fs, 'linkSync', (from: string, to: string) => {
    const name = names.shift();
    if (name) writeFileSync(name, 'of another program');
    // The second time on a disk that knows no links.
    if (names.length === 0 && name) throw fault('ENOTSUP');
    linkSync(from, to);
  });
  standIn(t);
  await end(begin(), 'new');
  await allGone(kept);
  assert.deepEqual(files(), {
    'report.csv': 'of another program',
    'report 2.csv': 'of another program',
    'report 3.csv': 'new',
  });
  assert.equal(asked.length, 3);
});

for (const fails of [false, true])
  test(`a disk without links ${fails ? 'that breaks keeps no empty file' : 'takes a file too'}`, async (t) => {
    const { begin, end, files, kept } = saving(t, 'report.csv');
    t.mock.method(console, 'warn', () => {});
    t.mock.method(fs, 'linkSync', () => {
      throw fault('ENOTSUP');
    });
    if (fails)
      t.mock.method(fs, 'renameSync', () => {
        throw fault('EIO');
      });
    standIn(t);
    await end(begin(), 'new');
    await allGone(kept);
    assert.deepEqual(files(), fails ? {} : { 'report.csv': 'new' });
    assert.deepEqual(told(), fails ? [NOT_SAVED] : []);
  });

const DOWNLOADED = '0081;676b0000;Tuturuuu;';
/** The mark after the copy, after it is set again, and whether that is enough. */
const MARKS: [string, string | null, string | null, string | null, boolean][] =
  [
    ['kept', DOWNLOADED, DOWNLOADED, null, true],
    ['without its name', DOWNLOADED, '0281;00000000;;', null, true],
    ['dropped, then set', DOWNLOADED, null, DOWNLOADED, true],
    ['dropped twice', DOWNLOADED, null, null, false],
    ['approved, then set', DOWNLOADED, '00c1;0;;', DOWNLOADED, true],
    ['approved twice', DOWNLOADED, '00c1;0;;', '00c1;0;;', false],
    ['never there', null, null, null, true],
  ];
for (const [name, held, copied, set, isSaved] of MARKS)
  for (const older of [null, 'older'])
    test(`the mark of a download on another disk: ${name}, ${older ?? 'no'} file`, async (t) => {
      const { begin, end, files, kept, path } = saving(t, 'report.csv');
      if (older) writeFileSync(path, older);
      t.mock.method(console, 'warn', () => {});
      const system = process.platform;
      Object.defineProperty(process, 'platform', { value: 'darwin' });
      t.after(() =>
        Object.defineProperty(process, 'platform', { value: system })
      );
      let onCopy: string | null = null;
      const answer = (file: string, args: string[]): string => {
        const last = args.at(-1) ?? '';
        if (file === '/bin/cp') {
          copyFileSync(args.at(-2) ?? '', last);
          onCopy = copied;
          return '';
        }
        assert.equal(file, '/usr/bin/xattr');
        if (args[0] === '-w') {
          assert.equal(args[2], held);
          onCopy = set;
          return '';
        }
        const mark = last.endsWith('.partial') ? onCopy : held;
        if (mark === null) throw new Error('No such xattr');
        return `${mark}\n`;
      };
      type Reply = (error: Error | null, out: string, said: string) => void;
      const stand = (file: string, args: string[], reply: Reply) => {
        try {
          reply(null, answer(file, args), '');
        } catch (error) {
          reply(error as Error, '', (error as Error).message);
        }
      };
      t.mock.method(child, 'execFile', stand as never);
      anotherDisk(t);
      await end(begin(), 'new');
      await allGone(kept);
      const before = older ? { 'report.csv': older } : {};
      assert.deepEqual(files(), isSaved ? { 'report.csv': 'new' } : before);
      assert.deepEqual(told(), isSaved ? [] : [NOT_SAVED]);
    });
