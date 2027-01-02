import { Database } from 'bun:sqlite';
import { closeSync, copyFileSync, fchmodSync, fstatSync, lstatSync, mkdtempSync, openSync, readdirSync, readSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { keepCrashCopy, rotateCrashCopies } from './crash-copy';
import { usedBefore } from './missing';
import { LumenError } from '../errors';
import { MIGRATIONS } from './database';

export class LostData extends Error {}

/** The files would not hold still. Nothing is known to be wrong with them, so a later start may pass. */
export class UnsettledData extends Error {}
/** Only the change times moved during a check. */
class TimesMoved extends Error {}
/** So often is a check done before the files count as restless. macOS moves a change time once, with its first mark. */
const CHECKS = 4;

const required = new Map<number, string[]>();
function schema(db: Database) {
  const objects = db.query("SELECT type, name, tbl_name, CASE WHEN type='trigger' THEN sql END FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'").values();
  const columns = (db.query(`SELECT m.name AS tbl, p.name AS col FROM sqlite_master m, pragma_table_info(m.name) p
    WHERE m.type = 'table' AND m.name NOT LIKE 'sqlite_%'`).all() as { tbl: string; col: string }[])
    .map(({ tbl, col }) => JSON.stringify([tbl, col]));
  return [...columns, ...objects.map(row => JSON.stringify(row))];
}

function validateSchema(db: Database, version: number, home: string, root: boolean) {
  if (!required.has(version)) {
    const expected = new Database(':memory:');
    try {
      for (const sql of MIGRATIONS.slice(0, version)) expected.exec(sql);
      required.set(version, schema(expected));
    } finally { expected.close(); }
  }
  const present = new Set(schema(db));
  if (required.get(version)!.some(column => !present.has(column))) throw new LostData();
  if (db.query('PRAGMA foreign_key_check').get()) throw new LostData();
  if (db.query("SELECT 1 FROM sqlite_master WHERE type='table' AND name='local_projects'").get()) {
    const workspaces = !!db.query('SELECT 1 FROM local_workspaces LIMIT 1').get();
    const projects = !!db.query('SELECT 1 FROM local_projects LIMIT 1').get();
    if (workspaces !== projects) throw new LostData();
    if (root) {
      const first = db.query('SELECT id FROM local_projects ORDER BY rowid LIMIT 1').get() as { id: string } | null;
      const prior = db.query("SELECT 1 FROM meta WHERE key GLOB 'setting.projects.*' LIMIT 1").get();
      const directory = join(home, 'projects');
      const info = lstatSync(directory, { throwIfNoEntry: false });
      if (info && !info.isDirectory()) throw new LostData();
      if (!first && (prior || (info && readdirSync(directory).some(id => /^[0-9a-f-]{36}$/.test(id))))) throw new LostData();
      if (first) {
        if (!/^[0-9a-f-]{36}$/.test(first.id)) throw new LostData();
        const saved = db.query("SELECT value FROM meta WHERE key = 'setting.projects.begun'").get() as { value: string } | null;
        let begun: unknown;
        try { begun = JSON.parse(saved?.value ?? '[]'); } catch { throw new LostData(); }
        if (!Array.isArray(begun) || begun.includes(first.id) ||
            lstatSync(join(directory, first.id), { throwIfNoEntry: false })) throw new LostData();
      }
    }
  }
  const result = db.query('PRAGMA quick_check(1)').get() as { quick_check: string };
  if (result.quick_check !== 'ok') throw new LostData();
}

// Only the process holding the exclusive service lock may do this first look.
// With no log to replay, SQLite on macOS can otherwise fail its very first
// read on a restored WAL-mode file with no sidecars.
const READONLY_URI = 0x01 | 0x40; // SQLITE_OPEN_READONLY | SQLITE_OPEN_URI
// A change time also moves when nobody touched the content: macOS does so when it
// notes on a file which app opened it for writing. So a moved one is not damage.
// It is a reason to read the content again, since it also moves with every write.
function family(path: string) {
  const inspect = (suffix: string) => {
    const f = lstatSync(path + suffix, { bigint: true, throwIfNoEntry: false });
    if (!f) return;
    if (!f.isFile() || BigInt(f.nlink) !== 1n) throw new LostData();
    return { size: BigInt(f.size), stamp: [f.dev, f.ino, f.size, f.mode, f.mtimeNs].join('/'), time: f.ctimeNs };
  };
  const file = inspect(''), wal = inspect('-wal'), shm = inspect('-shm'), journal = inspect('-journal');
  const all = [file, wal, shm, journal];
  return { file, wal, shm, journal, stamp: all.map(f => f?.stamp ?? '-').join('|'), times: all.map(f => f?.time ?? '-').join('|') };
}
type Family = ReturnType<typeof family>;

function unchanged(before: Family, after: Family) {
  if (after.stamp !== before.stamp) throw new LostData();
  if (after.times !== before.times) throw new TimesMoved();
}

// SQLite file format §§4.1–4.5. After a verified commit SQLite, on the
// private snapshot, decides the recovery boundary. Old frames, torn writes
// and apparent commits after a broken checksum are not a reason to lock out.
function needsCopy(fd: number, size: bigint) {
  const header = Buffer.alloc(32);
  if (size < 32n) return true;
  if (readSync(fd, header, 0, 32, 0) !== 32) throw new LostData();
  const page = header.readUInt32BE(8);
  if (![0x377f0682, 0x377f0683].includes(header.readUInt32BE(0)) ||
      header.readUInt32BE(4) !== 3007000 || page < 512 || page > 65536 || (page & (page - 1)) !== 0) return true;
  const little = header.readUInt32BE(0) === 0x377f0682;
  let a = 0, b = 0;
  function add(bytes: Buffer) {
    const word = (at: number) => little ? bytes.readUInt32LE(at) : bytes.readUInt32BE(at);
    for (let at = 0; at < bytes.length; at += 8) {
      a = (a + word(at) + b) >>> 0;
      b = (b + word(at + 4) + a) >>> 0;
    }
  }
  add(header.subarray(0, 24));
  if (a !== header.readUInt32BE(24) || b !== header.readUInt32BE(28)) return true;
  const frame = Buffer.alloc(24 + page);
  for (let at = 32; BigInt(at) < size; at += frame.length) {
    if (BigInt(at + frame.length) > size) return true;
    if (readSync(fd, frame, 0, frame.length, at) !== frame.length) throw new LostData();
    if (!frame.readUInt32BE(0) || frame.readUInt32BE(0) === 0xffffffff ||
        !frame.subarray(8, 16).equals(header.subarray(16, 24))) return true;
    add(frame.subarray(0, 8));
    add(frame.subarray(24));
    if (a !== frame.readUInt32BE(16) || b !== frame.readUInt32BE(20)) return true;
    if (frame.readUInt32BE(4)) return false;
  }
  // A header alone contains no transaction. A complete but uncommitted
  // prefix can also be the remains of an interrupted first save.
  return size > 32n;
}

// A schema alone is not evidence that this is someone's existing library.
// Never treat a damaged first save as an invitation to create a replacement.
function checkMain(path: string, root: boolean) {
  const db = new Database(pathToFileURL(path).href + '?immutable=1', READONLY_URI);
  try {
    const version = (db.query('PRAGMA user_version').get() as { user_version: number }).user_version;
    if (version < 1 || version > MIGRATIONS.length) throw new LostData();
    validateSchema(db, version, dirname(path), root);
    const tables = db.query("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('collections','records','chat_threads','local_projects','studio_entries','raw_inputs','facts','mind_sources','learning_items','data_lenses','dataset_snapshots','generations')").all() as { name: string }[];
    if (!tables.some(({ name }) => db.query('SELECT 1 FROM "' + name + '" LIMIT 1').get())) {
      throw new LumenError('recovery_no_records', 409, 'No saved records were found before the interrupted change. Keep lumen.db and lumen.db-wal together.');
    }
  } finally { db.close(); }
}

// Run every cleanup in order. A failed read takes priority over a later
// cleanup failure, but cleanup alone must still invalidate a successful read.
function withCleanup<T>(work: () => T, ...cleanup: (() => void)[]): T {
  let result: T;
  let failure: { error: unknown } | undefined;
  try {
    result = work();
  } finally {
    for (const finish of cleanup) {
      try { finish(); } catch (error) { failure ??= { error }; }
    }
  }
  if (failure) throw failure.error;
  return result;
}

/** `read` only reads: it is called again if the change times move while it does. */
export function checkData<T>(path: string, initial: boolean, active: boolean, read: (db: Database) => T, desktop = true, recovery?: () => void): T | undefined {
  for (let left = CHECKS; left > 0; left--) {
    try { return checkOnce(path, initial, active, read, desktop, recovery); }
    catch (error) { if (!(error instanceof TimesMoved)) throw error; }
  }
  throw new UnsettledData();
}

function checkOnce<T>(path: string, initial: boolean, active: boolean, read: (db: Database) => T, desktop: boolean, recovery?: () => void): T | undefined {
  const onlyInitial = (withFiles: boolean) => {
    if (!initial) return false;
    if (!desktop) {
      if (usedBefore(dirname(path))) throw new LumenError('database_missing', 409, path);
      return true;
    }
    // Desktop keeps prior-use evidence beside data. Check for any entry,
    // including an unreadable or dangling one, without following links.
    const parent = dirname(dirname(path));
    if (['kept-data', 'used'].some(name => lstatSync(join(parent, name), { throwIfNoEntry: false }))) return false;
    const allowed = new Set(['lumen.instance.lock', 'lumen.instance.lock.clear', '.DS_Store', 'sample-packs']);
    if (withFiles) for (const suffix of ['', '-wal', '-shm', '-journal']) allowed.add('lumen.db' + suffix);
    return readdirSync(dirname(path)).every(name => allowed.has(name));
  };
  if (lstatSync(join(dirname(path), '.restore-pending'), { throwIfNoEntry: false })) throw new LostData();
  const before = family(path);
  const { file, wal, journal } = before;
  const pending = !!(wal?.size || journal?.size);
  if (!file || !file.size) {
    if (pending || !onlyInitial(!!file)) throw new LostData();
    return;
  }
  if (file.size < 100n) throw new LostData();
  if (!active) {
    const header = Buffer.alloc(100);
    const fd = openSync(path, 'r');
    withCleanup(() => {
      if (readSync(fd, header, 0, header.length, 0) !== header.length ||
          !header.subarray(0, 16).equals(Buffer.from('SQLite format 3\0'))) throw new LostData();
      // A first migration may already have committed in WAL. Only SQLite
      // decides its version. Never mistake an incomplete log for a fresh DB.
      if (header.readUInt32BE(60) === 0 && (journal?.size ||
          (wal?.size ? wal.size < 32n : !onlyInitial(true)))) throw new LostData();
    }, () => closeSync(fd));
  }
  const immutable = !active && !pending;
  if (!active) unchanged(before, family(path));
  // SQLite can update a shared-memory index even through a read-only WAL handle.
  // Inspect an inactive database with pending writes on a private snapshot.
  if (!active && wal?.size) {
    const fd = openSync(path + '-wal', 'r');
    if (withCleanup(() => needsCopy(fd, wal.size), () => closeSync(fd))) {
      if (journal?.size) throw new LostData();
      checkMain(path, initial);
      recovery?.();
    }
  }
  const scratch = !active && pending ? mkdtempSync(join(tmpdir(), 'lumen-check-')) : undefined;
  return withCleanup(() => {
    let source = path;
    if (scratch) {
      source = join(scratch, 'snapshot.db');
      copyFileSync(path, source);
      if (wal?.size) copyFileSync(path + '-wal', source + '-wal');
      if (journal?.size) copyFileSync(path + '-journal', source + '-journal');
      unchanged(before, family(path));
    }
    const db = immutable
      ? new Database(pathToFileURL(path).href + '?immutable=1', READONLY_URI)
      : new Database(source, { readonly: true });
    return withCleanup(() => {
      const row = db.query('PRAGMA user_version').get() as { user_version: number };
      if (row.user_version > MIGRATIONS.length) throw new Error('Newer service data');
      if (row.user_version === 0) {
        if (pending || !onlyInitial(true) || db.query('SELECT 1 FROM sqlite_master LIMIT 1').get()) throw new LostData();
      } else if (row.user_version < 0 || !db.query("SELECT 1 FROM sqlite_master WHERE type='table' AND name='meta'").get()) {
        throw new LostData();
      }
      if (!active && row.user_version > 0) validateSchema(db, row.user_version, dirname(path), initial);
      return read(db);
    }, () => db.close());
  }, () => {
    if (scratch) rmSync(scratch, { recursive: true, force: true });
  }, () => {
    if (!active) unchanged(before, family(path));
  });
}

// The caller owns the instance lock. Carry the file and directory identities over
// the handoff to SQLite, including the gap before a writable handle is returned.
export function checkedFile(path: string, initial: boolean, desktop: boolean) {
  const folder = dirname(path);
  const identity = () => {
    const dir = lstatSync(folder, { bigint: true });
    if (!dir.isDirectory()) throw new LostData();
    return [dir.dev, dir.ino, family(path).stamp].join('/');
  };
  const original = identity();
  const parent = original.split('/').slice(0, 2).join('/');
  const sidecars = () => {
    const { wal, shm, journal } = family(path);
    return [wal, shm, journal].map(entry => entry?.stamp ?? '-').join('|');
  };
  const prior = sidecars();
  const check = () => {
    let recovery = false;
    const version = checkData(path, initial, false, db =>
      (db.query('PRAGMA user_version').get() as { user_version: number }).user_version, desktop, () => { recovery = true; });
    return { version, recovery };
  };
  let times = family(path).times;
  const { version, recovery } = check();
  // The same files, and their content was read since a change time last moved.
  const settle = () => {
    for (let left = CHECKS; ; left--) {
      if (identity() !== original) throw new LostData();
      const now = family(path).times;
      if (now === times) return;
      if (!left) throw new UnsettledData();
      const again = check();
      if (again.version !== version || again.recovery !== recovery) throw new LostData();
      times = now;
    }
  };
  settle();
  const absent = !family(path).file;
  settle();
  return {
    version, recovery,
    reserve(onCopy?: (copyId: string) => void) {
      settle();
      if (recovery) {
        const copyId = keepCrashCopy(path, () => identity() === original);
        onCopy?.(copyId);
      }
      rotateCrashCopies(folder);
      settle();
      const fd = openSync(path, absent ? 'wx+' : 'r+', 0o600);
      const matches = () => {
        const held = fstatSync(fd, { bigint: true });
        const entry = lstatSync(path, { bigint: true });
        if (!held.isFile() || BigInt(held.nlink) !== 1n || held.ino !== entry.ino || held.dev !== entry.dev ||
            !identity().startsWith(parent + '/') || prior !== sidecars()) throw new LostData();
      };
      try {
        matches();
        const expected = identity();
        if ((!absent && expected !== original) || (absent && fstatSync(fd).size !== 0)) throw new LostData();
        // Opening it for writing is what makes macOS note the app on the file.
        if (!absent) settle();
        return {
          verify() {
            matches();
            if (identity() !== expected) throw new LostData();
            if (!absent) settle();
            if (process.platform !== 'win32' && (fstatSync(fd).mode & 0o777) !== 0o600) fchmodSync(fd, 0o600);
            matches();
          },
          close() { closeSync(fd); },
        };
      } catch (error) { closeSync(fd); throw error; }
    },
  };
}
