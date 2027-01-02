import { expect, test } from 'bun:test';
import { spawn } from 'node:child_process';
import { chmodSync, closeSync, copyFileSync, linkSync, openSync, readdirSync, readSync, statSync, symlinkSync, existsSync, mkdirSync, readFileSync, renameSync, truncateSync, utimesSync, writeFileSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { openDatabase } from '../src/db/database';
import { keepCrashCopy } from '../src/db/crash-copy';
import { checkData, checkedFile, LostData, UnsettledData } from '../src/db/preflight';
import { signalGroup } from '../src/desktop/group';
import { openReservedLog } from '../src/desktop/guardian';
import { serviceOrigin, serviceURL } from './service-endpoint';
import { databasePath } from '../src/paths';
import { Catalog } from '../src/workspaces/catalog';
import { temporaryHome } from './helpers';

test.skipIf(process.platform === 'win32')('a reserved log stays bound to the checked file after replacement', () => {
  const { home, cleanup } = temporaryHome();
  const log = join(home, 'engine.log');
  const target = join(home, 'other');
  try {
    writeFileSync(log, '', { mode: 0o600 });
    writeFileSync(target, 'untouched');
    const fd = openReservedLog(log);
    try {
      renameSync(log, join(home, 'first'));
      symlinkSync(target, log);
      expect(readSync(fd, Buffer.alloc(1), 0, 1, 0)).toBe(0);
    } finally { closeSync(fd); }
    expect(() => openReservedLog(log)).toThrow();
    expect(readFileSync(target, 'utf8')).toBe('untouched');
    const first = join(home, 'first');
    chmodSync(first, 0o644);
    expect(() => openReservedLog(first)).toThrow();
    chmodSync(first, 0o600);
    linkSync(first, join(home, 'alias'));
    expect(() => openReservedLog(first)).toThrow();
  } finally { cleanup(); }
});

test('test requests stay on a numeric loopback port', () => {
  for (const port of [undefined, 0, 1023, 65536, 1500.5, '4096', '4096@example.invalid']) {
    expect(() => serviceOrigin(port)).toThrow();
  }
  const origin = serviceOrigin(4096);
  expect(serviceURL(origin, '/api/meta')).toBe('http://127.0.0.1:4096/api/meta');
  expect(() => serviceURL('http://example.invalid:4096', '/api/meta')).toThrow();
  expect(() => serviceURL(origin, '//example.invalid')).toThrow();
});

for (const failRead of [true, false]) {
  test('preflight rejects a changed snapshot and preserves the first error, read fails: ' + failRead, () => {
    const { home, cleanup } = temporaryHome();
    const path = databasePath(home);
    const original = new Error('read failed');
    let caught: unknown;
    try {
      openDatabase(path).close();
      try {
        checkData(path, true, false, () => {
          renameSync(path, join(home, 'moved.db'));
          if (failRead) throw original;
          return true;
        });
      } catch (error) { caught = error; }
      expect(existsSync(join(home, 'moved.db'))).toBe(true);
      if (failRead) expect(caught).toBe(original);
      else expect(caught).toBeInstanceOf(LostData);
    } finally { cleanup(); }
  });
}

for (const state of ['missing', 'replacement', 'fresh', 'after reservation']) {
  test('no write after a checked path changes: ' + state, () => {
    const { home, cleanup } = temporaryHome();
    const path = databasePath(home);
    try {
      if (state !== 'fresh') openDatabase(path).close();
      const checked = checkedFile(path, true, true);
      const verify = state === 'after reservation' ? checked.reserve() : undefined;
      if (state !== 'fresh') renameSync(path, join(home, 'kept.db'));
      if (state !== 'missing') writeFileSync(path, 'replacement');
      if (verify) { try { expect(() => verify.verify()).toThrow(LostData); } finally { verify.close(); } }
      else expect(() => checked.reserve()).toThrow(LostData);
      if (state === 'missing') expect(existsSync(path)).toBe(false);
      else expect(readFileSync(path, 'utf8')).toBe('replacement');
    } finally { cleanup(); }
  });
}

test('an unsuccessful project open leaves no live writer in the catalog', () => {
  const { home, cleanup } = temporaryHome();
  const root = openDatabase(databasePath(home));
  try {
    const folder = join(home, 'project');
    mkdirSync(folder);
    const catalog = new Catalog(root, home);
    expect(() => catalog.using(folder, () => { throw new Error('stopped'); })).toThrow('stopped');
    const path = databasePath(folder);
    const child = openDatabase(path);
    try { child.run('DROP TRIGGER usage_daily_record'); } finally { child.close(); }
    expect(() => catalog.readFile(path, () => true)).toThrow(LostData);
    expect(catalog.readFile(databasePath(home), () => true)).toBe(true);
  } finally { root.close(); cleanup(); }
});

test('exclusive creation stays bound to the original file and sidecars until SQLite opens', () => {
  for (const swap of ['database', 'sidecar', 'parent']) {
    const { home, cleanup } = temporaryHome();
    const folder = join(home, 'data');
    mkdirSync(folder);
    const path = databasePath(folder);
    const reservation = checkedFile(path, true, true).reserve();
    try {
      if (swap === 'parent') {
        renameSync(folder, join(home, 'saved'));
        mkdirSync(folder);
      } else if (swap === 'database') renameSync(path, join(folder, 'original'));
      const replacement = swap === 'sidecar' ? path + '-wal' : path;
      writeFileSync(replacement, 'unchanged', { mode: 0o640 });
      expect(() => reservation.verify()).toThrow(LostData);
      expect(readFileSync(replacement, 'utf8')).toBe('unchanged');
    } finally { reservation.close(); cleanup(); }
  }
});

/** Moves only the change time, as macOS does when it notes on a file which app opened it. */
function touchOnly(path: string) {
  const before = statSync(path, { bigint: true });
  Bun.sleepSync(2);
  chmodSync(path, Number(before.mode) & 0o777);
  const after = statSync(path, { bigint: true });
  expect(after.ctimeNs).toBeGreaterThan(before.ctimeNs);
  expect([after.mtimeNs, after.size, after.ino]).toEqual([before.mtimeNs, before.size, before.ino]);
}
/** A database with something in it, closed and whole. */
function aLibrary(home: string) {
  const path = databasePath(home);
  const db = openDatabase(path);
  db.run("INSERT INTO meta (key, value) VALUES ('kept', 'yes')");
  db.run('PRAGMA wal_checkpoint(TRUNCATE)');
  db.close();
  return path;
}

test('a change time that moves alone is no damage at any step, and the library opens', () => {
  const { home, cleanup } = temporaryHome();
  try {
    const path = aLibrary(home);
    const checked = checkedFile(path, true, true);
    touchOnly(path);
    const reservation = checked.reserve();
    touchOnly(path);
    const db = openDatabase(path, undefined, undefined, true, reservation);
    try { expect(db.query("SELECT value FROM meta WHERE key = 'kept'").get()).toEqual({ value: 'yes' }); }
    finally { db.close(); }
    let reads = 0;
    expect(checkData(path, true, false, () => { if (!reads++) touchOnly(path); return 'read'; })).toBe('read');
    expect(reads).toBe(2);
  } finally { cleanup(); }
});

test('files whose change time never rests are not called damaged, and the tries end', () => {
  const { home, cleanup } = temporaryHome();
  try {
    const path = aLibrary(home);
    let reads = 0;
    expect(() => checkData(path, true, false, () => { reads++; touchOnly(path); })).toThrow(UnsettledData);
    expect(reads).toBe(4);
  } finally { cleanup(); }
});

/** A library whose log was cut off in the middle of a save. */
function aTornLibrary(home: string) {
  const path = aLibrary(home);
  const db = openDatabase(path);
  db.run("INSERT INTO collections (id, kind, name, fields, created_at, updated_at, updated_by) VALUES ('c', 'dataset', 'Invented', '[]', 1, 1, 'd')");
  db.run('PRAGMA wal_checkpoint(TRUNCATE)');
  db.close();
  writeFileSync(path + '-wal', Buffer.alloc(128, 77), { mode: 0o600 });
  return path;
}

test('a change time that moves while the copy after a crash is made is no damage', () => {
  const { home, cleanup } = temporaryHome();
  try {
    const path = aTornLibrary(home);
    const checked = checkedFile(path, true, true);
    expect(checked.recovery).toBe(true);
    touchOnly(path + '-wal');
    const reservation = checked.reserve(() => { touchOnly(path); touchOnly(path + '-wal'); });
    try { touchOnly(path + '-wal'); reservation.verify(); } finally { reservation.close(); }
    expect(readdirSync(join(home, 'crash-copies'))).toHaveLength(1);
  } finally { cleanup(); }
});

test('repeated starts on the same torn log keep one copy and push no older one out', () => {
  const { home, cleanup } = temporaryHome();
  try {
    const path = aTornLibrary(home);
    const copies = () => readdirSync(join(home, 'crash-copies')).sort();
    const ids = [1, 2, 3].map(size => {
      writeFileSync(path + '-wal', Buffer.alloc(128 * size, 77));
      Bun.sleepSync(2);
      return keepCrashCopy(path, () => true);
    });
    for (let start = 0; start < 4; start++) checkedFile(path, true, true).reserve(id => expect(id).toBe(ids[2]!)).close();
    expect(copies()).toEqual(ids.toSorted());
    writeFileSync(path + '-wal', Buffer.alloc(384, 78));
    expect(ids).not.toContain(keepCrashCopy(path, () => true));
    expect(copies()).toHaveLength(4);
  } finally { cleanup(); }
});

const spoil = (path: string, bytes: Buffer, at: number) => {
  const fd = openSync(path, 'r+');
  try { writeSync(fd, bytes, 0, bytes.length, at); } finally { closeSync(fd); }
};
const changes: Record<string, (path: string, home: string) => void> = {
  'exchanged for an equal copy'(path, home) {
    const { atime, mtime } = statSync(path);
    renameSync(path, join(home, 'kept.db'));
    copyFileSync(join(home, 'kept.db'), path);
    utimesSync(path, atime, mtime);
  },
  'cut'(path) { truncateSync(path, statSync(path).size - 4096); },
  'changed in place at the same size'(path) { Bun.sleepSync(2); spoil(path, Buffer.from('other'), 4096 * 3); },
  // Every time a person can set is put back, so only the content can tell.
  'damaged in place with its old times'(path) {
    const { atime, mtime, size } = statSync(path);
    // A whole second survives being put back; a part of one may be rounded.
    utimesSync(path, atime, mtime);
    spoil(path, Buffer.alloc(size - 4096, 0xa5), 4096);
    utimesSync(path, atime, mtime);
  },
  'given another log'(path) { writeFileSync(path + '-wal', 'not a log', { mode: 0o600 }); },
};
for (const [name, change] of Object.entries(changes)) {
  for (const step of ['before the reservation', 'after it']) {
    test(`a file is refused when it was ${name}, ${step}`, () => {
      const { home, cleanup } = temporaryHome();
      try {
        const path = aLibrary(home);
        const whole = new Date(Math.floor(Date.now() / 1000) * 1000 - 60_000);
        utimesSync(path, whole, whole);
        const checked = checkedFile(path, true, true);
        const reservation = step === 'after it' ? checked.reserve() : undefined;
        change(path, home);
        const left = readFileSync(path);
        let caught: unknown;
        try { reservation ? reservation.verify() : checked.reserve().close(); }
        catch (error) { caught = error; }
        finally { reservation?.close(); }
        expect(caught instanceof LostData || /^SQLITE_(CORRUPT|NOTADB)/.test(String((caught as { code?: unknown })?.code))).toBe(true);
        expect(readFileSync(path).equals(left)).toBe(true);
      } finally { cleanup(); }
    });
  }
}

test.skipIf(process.platform === 'win32')('a signal to a group that has just ended keeps the number it ended with', async () => {
  for (let n = 0; n < 10; n++) {
    const child = spawn('/bin/sh', ['-c', 'exit 74'], { detached: true, stdio: ['ignore', 'pipe', 'ignore'] });
    const code = new Promise<number | null>(resolve => { child.once('exit', resolve); });
    // The output closes before the end is taken note of. macOS answers EPERM there.
    await new Promise<void>((resolve, reject) => {
      child.stdout.once('end', () => { try { signalGroup(child.pid!, 'SIGTERM'); resolve(); } catch (error) { reject(error); } }).resume();
    });
    expect(await code).toBe(74);
  }
});
