import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { followArchive } from '../src/main/lumen-data/archive.ts';
import { SPARE_BYTES } from '../src/main/lumen-data/export-all.ts';
import { mayExportAll } from '../src/main/lumen-data/words.ts';
import {
  archiveOf,
  ENTRIES,
  type Entry,
  headOf,
} from './lumen-archive-help.ts';
import { fixture, folder, No, SPACE } from './lumen-data-host.ts';

const NAME = 'lumenData.exportAll';
const SIZE = 'GET /api/activity/storage';
const FILE = 'GET /api/data/research-export';
const STEPS = [
  ...['project', 'GET /api/workspaces', SIZE, 'ask'],
  ...['choose Example DAY.tar', 'free', FILE],
];
const whole = archiveOf(ENTRIES);

/** A file with this name is there already, and must stay as it was. */
function start(t: TestContext) {
  const made = fixture(t);
  const path = join(folder, 'All.tar');
  made.state.path = path;
  writeFileSync(path, 'old');
  const isOld = () => {
    assert.deepEqual(readdirSync(folder), ['All.tar']);
    assert.equal(readFileSync(path, 'utf8'), 'old');
  };
  return { ...made, path, isOld };
}

/** An answer that comes in parts. `before` runs before each of them. */
const inParts = (parts: Uint8Array[], before: (at: number) => void) => {
  let at = 0;
  return new Response(
    new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          before(at);
          const part = parts[at++];
          if (part) controller.enqueue(part);
          else controller.close();
        },
      },
      { highWaterMark: 0 }
    )
  );
};

test('it says the size and what is in it, and then all of it is there', async (t) => {
  const { run, steps, questions, path } = start(t);
  assert.deepEqual(await run(NAME), { value: null });
  assert.deepEqual(steps, STEPS);
  assert.equal(questions.length, 1);
  assert.match(questions[0]?.detail ?? '', /original files.*about 0\.1 MB/s);
  assert.deepEqual(readdirSync(folder), ['All.tar']);
  assert.deepEqual(readFileSync(path), whole);
  assert.equal(statSync(path).mode & 0o777, 0o600);
});

test('the question has the size in both languages, or says that nobody knows it', () => {
  const said = (language: 'en' | 'vi', size: number | null) =>
    mayExportAll(language, 'Example', size).detail;
  assert.match(said('en', 2_340_000_000), /about 2\.3 GB\./);
  assert.match(said('vi', 2_340_000_000), /khoảng 2,3 GB\./);
  assert.match(said('en', 45_000_000), /about 45 MB\./);
  assert.match(said('en', null), /can’t tell how large/);
  assert.match(said('vi', null), /không xác định được tệp sẽ lớn bao nhiêu/);
});

test('a count that isn’t done is asked for again, and one that fails stops nothing', async (t) => {
  const { run, steps, state, questions } = start(t);
  let looks = 0;
  state.at[SIZE] = () => {
    looks += 1;
    return looks < 2 ? { app: 'lumen', counting: true } : undefined;
  };
  assert.deepEqual(await run(NAME), { value: null });
  assert.equal(steps.filter((step) => step === SIZE).length, 2);
  assert.match(questions[0]?.detail ?? '', /about 0\.1 MB/);
  state.at[SIZE] = () => new No(500, 'internal_error');
  assert.deepEqual(await run(NAME), { value: null });
  assert.match(questions[1]?.detail ?? '', /can’t tell how/);
});

test('a no, a closed window and a wrong ending ask the engine for nothing', async (t) => {
  const { run, steps, state, isOld } = start(t);
  state.yes = false;
  assert.deepEqual(await run(NAME), { code: 'cancelled' });
  state.yes = true;
  state.path = null;
  assert.deepEqual(await run(NAME), { code: 'cancelled' });
  state.path = join(folder, 'All.zip');
  assert.deepEqual(await run(NAME), { code: 'wrong_ending_tar' });
  assert.ok(!steps.includes(FILE));
  isOld();
});

test('without enough space nothing is written, and it stops before the disk is full', async (t) => {
  const { run, steps, state, isOld, path, questions } = start(t);
  const { originals, records } = SPACE.count.types;
  state.free = SPARE_BYTES + originals + records - 1;
  assert.deepEqual(await run(NAME), { code: 'disk_full' });
  assert.ok(!steps.includes(FILE));
  isOld();
  // It is larger than the count, and only on the way does that show.
  state.free = SPARE_BYTES + whole.length - 1;
  assert.deepEqual(await run(NAME), { code: 'disk_full' });
  assert.ok(steps.includes(FILE));
  isOld();
  // An engine that never says a size: noticed on the way, nothing is left.
  state.at[SIZE] = () => new No(404, 'not_found');
  assert.deepEqual(await run(NAME), { code: 'disk_full' });
  assert.match(questions.at(-1)?.detail ?? '', /can’t tell how large/);
  isOld();
  // A disk that doesn’t say how much is free takes it as well.
  state.free = null;
  assert.deepEqual(await run(NAME), { value: null });
  assert.deepEqual(readFileSync(path), whole);
});

test('half an archive never takes the place of a file', async (t) => {
  const { run, state, isOld } = start(t);
  const [first, second, third, ...rest] = ENTRIES as [Entry, Entry, Entry];
  for (const [what, bytes] of Object.entries({
    nothing: Buffer.alloc(0),
    'no end': whole.subarray(0, -1_024),
    'half an end': whole.subarray(0, -512),
    'a cut block': whole.subarray(0, -1),
    'cut inside of a file': whole.subarray(0, 512 * 9),
    'something after the end': Buffer.concat([whole, Buffer.alloc(512)]),
    'only an end': Buffer.alloc(1_024),
    'without the facts': archiveOf([first, second]),
    'another order': archiveOf([second, first, third, ...rest]),
    'a way out': archiveOf([...ENTRIES, ['raw/../x', 'x']]),
    'another name': archiveOf([...ENTRIES, ['notes.txt', 'x']]),
  })) {
    state.at[FILE] = () => new Response(new Uint8Array(bytes));
    assert.deepEqual(await run(NAME), { code: 'not_exported' }, what);
    isOld();
  }
  state.at[FILE] = () => new No(500, 'internal_error');
  assert.deepEqual(await run(NAME), { code: 'not_exported' });
  isOld();
});

test('an archive is followed the same way however it is cut into parts', () => {
  for (const size of [1, 511, 512, 513, whole.length]) {
    const archive = followArchive();
    for (let at = 0; at < whole.length; at += size)
      archive.push(whole.subarray(at, at + size));
    archive.end();
    assert.equal(archive.size, whole.length);
  }
  // A head whose sum is wrong, and one that is no plain file.
  const broken = Buffer.from(whole);
  broken[105] = 0x31;
  assert.throws(() => followArchive().push(broken), /bad_answer/);
  const link = headOf('processed.json', 0);
  link[156] = 0x32;
  assert.throws(() => followArchive().push(link), /bad_answer/);
});

const CHANGES = {
  'the app locks': ['open', 'cancelled'],
  'somebody else signs in': ['same', 'cancelled'],
  'the page goes': ['here', 'cancelled'],
} as const;
for (const [what, [flag, code]] of Object.entries(CHANGES))
  test(`nothing is left once ${what}, at any step and in the middle of the file`, async (t) => {
    for (const at of STEPS) {
      const { run, steps, state, isOld } = start(t);
      state.at[at] = () => {
        state[flag] = false;
      };
      assert.deepEqual(await run(NAME), { code }, at);
      assert.equal(steps.at(-1), at);
      isOld();
      t.mock.restoreAll();
    }
    const { run, state, isOld } = start(t);
    let wasBeside = false;
    state.at[FILE] = () =>
      inParts([whole.subarray(0, 700), whole.subarray(700)], (part) => {
        if (part !== 1) return;
        wasBeside = readdirSync(folder).length === 2;
        state[flag] = false;
      });
    assert.deepEqual(await run(NAME), { code });
    assert.ok(wasBeside);
    isOld();
  });

test('the question says in both languages that nothing is hidden in original files', () => {
  const said = (language: 'en' | 'vi') =>
    mayExportAll(language, 'Example', null).detail;
  assert.match(
    said('en'),
    /Original files are saved exactly as they are.*keys or private details in them aren’t hidden/
  );
  assert.match(said('en'), /the text Tuturuuu could read from them/);
  assert.match(
    said('vi'),
    /Tệp gốc được lưu nguyên vẹn.*khóa hoặc thông tin riêng tư trong đó không được ẩn đi/
  );
  assert.match(said('vi'), /phần chữ mà Tuturuuu đọc được/);
});

test('a lock during the writing of a part is noticed before the next one', async (t) => {
  const { run, state, isOld } = start(t);
  const asked: number[] = [];
  state.at[FILE] = () =>
    inParts([whole.subarray(0, 700), whole.subarray(700)], (part) => {
      asked.push(part);
    });
  // It locks as soon as the first part lies on the disk.
  let isLocked = false;
  Object.defineProperty(state, 'open', {
    get: () => {
      isLocked ||= readdirSync(folder).some(
        (name) => name !== 'All.tar' && statSync(join(folder, name)).size > 0
      );
      return !isLocked;
    },
  });
  assert.deepEqual(await run(NAME), { code: 'cancelled' });
  assert.ok(isLocked);
  assert.deepEqual(asked, [0]);
  isOld();
});

test('an engine that ends in the middle leaves the old file', async (t) => {
  const { run, state, isOld } = start(t);
  state.at[FILE] = () =>
    inParts([whole.subarray(0, 700)], (part) => {
      if (part === 1) throw new Error('gone');
    });
  assert.deepEqual(await run(NAME), { code: 'not_exported' });
  isOld();
  state.at[FILE] = () =>
    inParts([whole.subarray(0, 700), whole.subarray(700)], (part) => {
      if (part === 1 && state.engine)
        state.engine = { ...state.engine, secret: 'fake-other' };
    });
  assert.deepEqual(await run(NAME), { code: 'not_exported' });
  isOld();
});

test('a place that can’t be written says so', async (t) => {
  const { run, state, isOld } = start(t);
  state.path = join(folder, 'missing', 'All.tar');
  assert.deepEqual(await run(NAME), { code: 'not_saved' });
  isOld();
});

test('a disk that is full before anybody knew it leaves nothing', async (t) => {
  const { run, state, isOld, path } = start(t);
  state.at[SIZE] = () => new No(404, 'not_found');
  state.free = null;
  const file = await open(path);
  t.mock.method(Object.getPrototypeOf(file), 'writeFile', async () => {
    const said = { code: 'ENOSPC', syscall: 'write' };
    throw Object.assign(new Error('full'), said);
  });
  await file.close();
  assert.deepEqual(await run(NAME), { code: 'disk_full' });
  isOld();
});

test('the app takes its half file away when it quits in the middle', () => {
  const save = pathToFileURL(
    join(import.meta.dirname, '../src/main/pages/save-file.ts')
  );
  const path = join(folder, 'All.tar');
  writeFileSync(path, 'old');
  const code = `
    import { readdirSync } from 'node:fs';
    import { writeBeside } from ${JSON.stringify(save.href)};
    await writeBeside(${JSON.stringify(path)}, async (file) => {
      await file.writeFile('half');
      console.log(readdirSync(${JSON.stringify(folder)}).length);
      process.exit(0);
    });`;
  const args = ['--input-type=module', '-e', code];
  const { stdout, status } = spawnSync(process.execPath, args, {
    encoding: 'utf8',
  });
  assert.deepEqual([stdout.trim(), status], ['2', 0]);
  assert.deepEqual(readdirSync(folder), ['All.tar']);
  assert.equal(readFileSync(path, 'utf8'), 'old');
});
