// Run from the staged desktop app after tsc, before packaging.
// The hosted computer has two drives: one for the system, one for the work.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs, {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { registerHooks, syncBuiltinESMExports } from 'node:module';
import { join, parse, resolve } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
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

/** The copy on the other drive loses its mark, and a new one goes as `onMark` says. */
function withoutMarks(t, onMark) {
  const { writeFileSync: write } = fs;
  const copy = t.mock.method(fs.promises, 'copyFile', async (from, to) =>
    write(to, readFileSync(from))
  );
  const mark = t.mock.method(fs, 'writeFileSync', (to, ...rest) =>
    String(to).endsWith('.partial' + MARK)
      ? onMark(String(to).slice(0, -MARK.length))
      : write(to, ...rest)
  );
  syncBuiltinESMExports();
  return () => {
    copy.mock.restore();
    mark.mock.restore();
    syncBuiltinESMExports();
    assert.equal(
      mark.mock.calls.some(({ arguments: [to] }) =>
        String(to).endsWith('.partial' + MARK)
      ),
      true
    );
  };
}
const fail = (code) => () => {
  throw Object.assign(new Error(code), { code });
};

test('Tells a drive that keeps no marks from every other failure', async (t) => {
  const { DriveWithoutMarks, placeAt, putFile } = await import(
    pathToFileURL(file).href
  );
  const [here, there] = folders(t);
  const held = join(here, 'download');
  const path = join(there, 'report.txt');
  for (const [name, onMark, isTheDrive] of [
    ...['ENOENT', 'EINVAL', 'EPERM', 'UNKNOWN'].map((code) => [
      code,
      fail(code),
      true,
    ]),
    ['the mark is lost without a word', () => {}, true],
    ['the disk is full', fail('ENOSPC'), false],
    // The drive was taken out, or another program removed the copy.
    [
      'the copy is gone',
      (copy) => {
        rmSync(copy);
        fail('ENOENT')();
      },
      false,
    ],
  ])
    for (const older of [null, 'older']) {
      rmSync(path, { force: true });
      writeFileSync(held, 'new');
      if (older) writeFileSync(path, older);
      const restore = withoutMarks(t, onMark);
      try {
        await assert.rejects(putFile(held, placeAt(path)), (error) => {
          assert.equal(error instanceof DriveWithoutMarks, isTheDrive, name);
          return true;
        });
      } finally {
        restore();
      }
      assert.deepEqual(readdirSync(there), older ? ['report.txt'] : []);
      if (older) assert.equal(readFileSync(path, 'utf8'), older);
    }
});

test('Copies no download that lost its mark on the way', async (t) => {
  const { DriveWithoutMarks, placeAt, putFile } = await import(
    pathToFileURL(file).href
  );
  const [here, there] = folders(t);
  const held = join(here, 'download');
  writeFileSync(held, 'new');
  const { linkSync } = fs;
  const link = t.mock.method(fs, 'linkSync', (from, to) => {
    // The same file again, but without the mark it just got.
    rmSync(held);
    writeFileSync(held, 'new');
    linkSync(from, to);
  });
  syncBuiltinESMExports();
  try {
    await assert.rejects(
      putFile(held, placeAt(join(there, 'report.txt'))),
      (error) => !(error instanceof DriveWithoutMarks)
    );
  } finally {
    link.mock.restore();
    syncBuiltinESMExports();
  }
  assert.equal(link.mock.callCount(), 1);
  assert.deepEqual(readdirSync(there), []);
});

test('Says why a drive without marks gets no download', async (t) => {
  // The stand-in for Electron that the app's own tests use.
  const fake = pathToFileURL(resolve('test/fake-electron.ts')).href;
  const hooks = registerHooks({
    resolve: (name, context, next) =>
      name === 'electron'
        ? { url: fake, format: 'module-typescript', shortCircuit: true }
        : next(name, context),
  });
  t.after(() => hooks.deregister());
  const { app, BaseWindow, dialog, seen } = await import(fake);
  const { saveDownload } = await import(
    pathToFileURL(resolve('dist/main/downloads.js')).href
  );
  const [here, there] = folders(t);
  const path = join(there, 'report.txt');
  const window = new BaseWindow();
  t.after(() => window.destroy());
  let locale = 'en';
  t.mock.method(app, 'getLocale', () => locale);
  t.mock.method(app, 'getPath', () => here);
  t.mock.method(console, 'warn', () => {});
  t.mock.method(dialog, 'showSaveDialog', async () => ({
    canceled: false,
    filePath: path,
  }));
  const until = async (isSo) => {
    for (let turn = 0; turn < 400 && !isSo(); turn += 1) await sleep(5);
    assert.ok(isSo());
  };
  const held = join(here, 'Unsaved downloads');
  const save = async (onMark) => {
    seen.boxes = [];
    const item = Object.assign(new EventEmitter(), {
      getFilename: () => 'report.txt',
      getState: () => 'completed',
      canResume: () => false,
      cancel: () => {},
      setSavePath: (to) => writeFileSync(to, 'new'),
    });
    const restore = withoutMarks(t, onMark);
    try {
      saveDownload({ preventDefault: () => assert.fail('Stopped') }, item);
      item.emit('done', {}, 'completed');
      await until(() => seen.boxes.length && !readdirSync(held).length);
    } finally {
      restore();
    }
    assert.deepEqual(readdirSync(there), []);
    assert.equal(seen.boxes.length, 1);
    return [seen.boxes[0].message, seen.boxes[0].detail];
  };
  for (const [language, title, drive, other] of [
    [
      'en',
      'The file wasn’t saved',
      /^This drive can’t keep the Windows download mark, .* save it to a folder on this computer\.$/u,
      /^Download it again\. If that doesn’t help, check the free space/u,
    ],
    [
      'vi',
      'Tệp chưa được lưu',
      /^Ổ đĩa này không giữ được dấu .* lưu vào một thư mục trên máy tính này\.$/u,
      /^Hãy tải lại tệp\. Nếu vẫn không được, hãy kiểm tra dung lượng trống/u,
    ],
  ]) {
    locale = language;
    for (const [code, wanted] of [
      ['ENOENT', drive],
      ['ENOSPC', other],
    ]) {
      const [message, detail] = await save(fail(code));
      assert.equal(message, title);
      assert.match(detail, wanted);
    }
  }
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
