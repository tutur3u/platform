// Run from the staged desktop app after tsc, before packaging.
// The hosted computer has two drives: one for the system, one for the work.
import assert from 'node:assert/strict';
import fs, {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join, parse, resolve } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

const file = resolve('dist/main/put-file.js');
const MARK = ':Zone.Identifier';
const TEXT = '[ZoneTransfer]\r\nZoneId=3\r\nHostUrl=https://example.com/\r\n';

function folders(t) {
  const { SystemRoot, RUNNER_TEMP } = process.env;
  const system = parse(SystemRoot).root;
  const places = [join(system, 'Users', 'Public'), RUNNER_TEMP].map((place) =>
    mkdtempSync(join(place, 'download-'))
  );
  t.after(() => {
    for (const place of places) rmSync(place, { recursive: true, force: true });
  });
  return places;
}

test('Saves downloads to another drive on Windows', async (t) => {
  assert.equal(process.platform, 'win32');
  assert.ok(!readFileSync(file, 'utf8').includes('child_process'));
  const { placeAt, putFile } = await import(pathToFileURL(file).href);
  const [here, there] = folders(t);
  assert.notEqual(statSync(here).dev, statSync(there).dev);
  const held = join(here, 'download');
  const begin = (text, mark) => {
    rmSync(held, { force: true });
    writeFileSync(held, text);
    if (mark) writeFileSync(held + MARK, mark);
  };

  const path = join(there, 'Báo cáo tháng 1.csv');
  for (const text of ['first', 'second']) {
    // The second one replaces the first, which the person saw there.
    begin(text, TEXT);
    assert.equal(await putFile(held, placeAt(path)), true);
    assert.equal(readFileSync(path, 'utf8'), text);
    assert.equal(readFileSync(path + MARK, 'utf8'), TEXT);
  }

  for (const seen of [null, 'seen']) {
    const other = join(there, `other ${seen}.txt`);
    if (seen) writeFileSync(other, seen);
    const place = placeAt(other);
    writeFileSync(other, 'of another program');
    begin('new', TEXT);
    assert.equal(await putFile(held, place), false);
    assert.equal(readFileSync(other, 'utf8'), 'of another program');
    assert.equal(readFileSync(held, 'utf8'), 'new');
  }

  rmSync(held);
  await assert.rejects(putFile(held, placeAt(join(there, 'missing.txt'))));
  assert.deepEqual(readdirSync(there).sort(), [
    'Báo cáo tháng 1.csv',
    'other null.txt',
    'other seen.txt',
  ]);
});

const ADDED = '[ZoneTransfer]\r\nZoneId=3\r\n';

test('Marks a download that came without a mark', async (t) => {
  const { placeAt, putFile } = await import(pathToFileURL(file).href);
  const [here, there] = folders(t);
  const held = join(here, 'download');
  const begin = (mark) => {
    rmSync(held, { force: true });
    writeFileSync(held, 'new');
    if (mark !== undefined) writeFileSync(held + MARK, mark);
  };
  const last = '\r\nLastWriterPackageFamilyName=sample\r\n';
  for (const folder of [here, there]) {
    for (const [name, before, after] of [
      ['none', undefined, ADDED],
      // Windows decides the zone. What it wrote stays, byte for byte.
      ...['0', '1', '2', '3', '4'].map((zone) => [
        'zone ' + zone,
        `[ZoneTransfer]\r\nZoneId=${zone}${last}`,
        `[ZoneTransfer]\r\nZoneId=${zone}${last}`,
      ]),
    ]) {
      const path = join(folder, `${name}.txt`);
      begin(before);
      assert.equal(await putFile(held, placeAt(path)), true);
      assert.equal(readFileSync(path, 'utf8'), 'new');
      assert.equal(readFileSync(path + MARK, 'utf8'), after);
    }
    // The person is asked again, and the second place gets the mark as well.
    const taken = join(folder, 'taken.txt');
    const place = placeAt(taken);
    writeFileSync(taken, 'of another program');
    begin();
    assert.equal(await putFile(held, place), false);
    assert.equal(readFileSync(taken, 'utf8'), 'of another program');
    assert.equal(existsSync(taken + MARK), false);
    const free = join(folder, 'free.txt');
    assert.equal(await putFile(held, placeAt(free)), true);
    assert.equal(readFileSync(free + MARK, 'utf8'), ADDED);
  }
});

test('Saves nothing without a mark that Windows can read', async (t) => {
  const { placeAt, putFile } = await import(pathToFileURL(file).href);
  const [here, there] = folders(t);
  const held = join(here, 'download');
  const { writeFileSync: write } = fs;
  const failed = Object.assign(new Error('No marks here'), { code: 'EINVAL' });
  const cases = [
    ['empty', ''],
    ['no zone', '[ZoneTransfer]\r\nHostUrl=https://example.com/\r\n'],
    ['no section', 'ZoneId=3\r\n'],
    [
      'refused',
      undefined,
      () => {
        throw failed;
      },
    ],
    ['dropped', undefined, () => {}],
  ];
  for (const folder of [here, there])
    for (const [name, mark, onMark] of cases)
      for (const older of [null, 'older']) {
        const path = join(folder, `${name} ${older}.txt`);
        rmSync(held, { force: true });
        write(held, 'new');
        if (mark !== undefined) write(held + MARK, mark);
        if (older) write(path, older);
        const names = readdirSync(folder).sort();
        const change = onMark
          ? t.mock.method(fs, 'writeFileSync', (to, ...rest) =>
              String(to).endsWith(MARK) ? onMark() : write(to, ...rest)
            )
          : null;
        syncBuiltinESMExports();
        try {
          await assert.rejects(putFile(held, placeAt(path)));
          if (change) assert.equal(change.mock.callCount(), 1);
        } finally {
          change?.mock.restore();
          syncBuiltinESMExports();
        }
        // No new file, no part of one, and an older one stays as it was.
        assert.deepEqual(readdirSync(folder).sort(), names);
        if (older) assert.equal(readFileSync(path, 'utf8'), older);
        if (mark !== undefined)
          assert.equal(readFileSync(held + MARK, 'utf8'), mark);
      }

  // A mark on a file that is gone must not make an empty one.
  rmSync(held);
  for (const folder of [here, there])
    await assert.rejects(putFile(held, placeAt(join(folder, 'missing.txt'))));
  assert.equal(existsSync(held), false);
  assert.equal(existsSync(join(here, 'missing.txt')), false);
});

test('Saves nothing on a drive that keeps no marks', async (t) => {
  const { placeAt, putFile } = await import(pathToFileURL(file).href);
  const [here, there] = folders(t);
  const held = join(here, 'download');
  const { writeFileSync: write } = fs;
  const inCopy = (path) => String(path).endsWith('.partial' + MARK);
  const copy = t.mock.method(fs.promises, 'copyFile', async (from, to) =>
    write(to, readFileSync(from))
  );
  const mark = t.mock.method(fs, 'writeFileSync', (to, ...rest) => {
    if (inCopy(to))
      throw Object.assign(new Error('No marks here'), { code: 'EINVAL' });
    write(to, ...rest);
  });
  syncBuiltinESMExports();
  try {
    for (const older of [null, 'older']) {
      const path = join(there, 'report.txt');
      write(held, 'new');
      if (older) write(path, older);
      await assert.rejects(putFile(held, placeAt(path)), { code: 'EINVAL' });
      assert.deepEqual(readdirSync(there), older ? ['report.txt'] : []);
      if (older) assert.equal(readFileSync(path, 'utf8'), older);
    }
  } finally {
    copy.mock.restore();
    mark.mock.restore();
    syncBuiltinESMExports();
  }
  assert.equal(copy.mock.callCount(), 2);
});

test('Keeps a mark that Windows writes at the last moment', async (t) => {
  const { placeAt, putFile } = await import(pathToFileURL(file).href);
  const [here] = folders(t);
  const held = join(here, 'download');
  writeFileSync(held, 'new');
  const { writeFileSync: write } = fs;
  const change = t.mock.method(fs, 'writeFileSync', (to, ...rest) => {
    write(held + MARK, TEXT);
    write(to, ...rest);
  });
  syncBuiltinESMExports();
  const path = join(here, 'late.txt');
  try {
    assert.equal(await putFile(held, placeAt(path)), true);
  } finally {
    change.mock.restore();
    syncBuiltinESMExports();
  }
  assert.equal(change.mock.callCount(), 1);
  assert.equal(readFileSync(path + MARK, 'utf8'), TEXT);
});
