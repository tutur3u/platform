import { Database } from 'bun:sqlite';
import { expect, test } from 'bun:test';
import { chmodSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openProject } from '../src/app';
import { openDatabase } from '../src/db/database';
import { backUpDatabase, hasTwin, listBackups } from '../src/db/upgrade-backup';
import { databasePath } from '../src/paths';
import { memoryKeychain, temporaryHome } from './helpers';

const open = (home: string) => openProject(home, { keychain: memoryKeychain(), logsPath: ':memory:' });
function atVersion(home: string, change: (version: number) => number) {
  const db = new Database(databasePath(home));
  const { user_version: version } = db.query('PRAGMA user_version').get() as { user_version: number };
  db.run(`PRAGMA user_version = ${change(version)}`);
  db.close();
  return version;
}

test('a project that cannot be upgraded does not get one more copy with every try', () => {
  const { home, cleanup } = temporaryHome();
  try {
    open(home).close();
    // The newest step runs again on tables that are there already, so it fails each time.
    const newest = atVersion(home, (version) => version - 1);
    for (let times = 0; times < 3; times += 1) expect(() => open(home)).toThrow();
    expect(listBackups(home)).toHaveLength(0);
    expect(atVersion(home, (version) => version)).toBe(newest - 1);
  } finally {
    cleanup();
  }
});

const versionOf = (path: string) => {
  const db = new Database(path, { readonly: true });
  try { return (db.query('PRAGMA user_version').get() as { user_version: number }).user_version; } finally { db.close(); }
};

test('the copy stays when a step went through before another one failed', () => {
  const { home, cleanup } = temporaryHome();
  try {
    open(home).close();
    // Step 22 has room for its tables again. Step 23 finds the table facts already there.
    const db = new Database(databasePath(home));
    for (const name of ['ideas', 'days', 'events', 'files', 'sources']) db.run(`DROP TABLE mind_${name}`);
    db.close();
    atVersion(home, () => 21);
    expect(() => open(home)).toThrow('facts');
    expect(atVersion(home, (version) => version)).toBe(22);
    const copies = listBackups(home);
    expect(copies).toHaveLength(1);
    expect(versionOf(join(home, 'backups', copies[0]!.name))).toBe(21);
  } finally {
    cleanup();
  }
});

test('a damaged database keeps one whole copy, however often it is tried', () => {
  const { home, cleanup } = temporaryHome();
  try {
    open(home).close();
    const path = databasePath(home);
    const db = new Database(path);
    for (const name of ['ideas', 'days', 'events', 'files', 'sources']) db.run(`DROP TABLE mind_${name}`);
    db.run('CREATE TABLE filler (data BLOB)');
    db.run('INSERT INTO filler VALUES (zeroblob(200000))');
    db.run('DROP TABLE filler');
    db.run('PRAGMA user_version = 21');
    db.run('PRAGMA wal_checkpoint(TRUNCATE)');
    db.close();
    // The list of free pages leads nowhere. Every row can still be read, but nothing new finds room.
    const bytes = readFileSync(path);
    const first = bytes.readUInt32BE(32);
    expect(first).toBeGreaterThan(0);
    bytes.writeUInt32BE(0xfffffff0, 32);
    writeFileSync(path, bytes);
    for (let times = 0; times < 3; times += 1) {
      let code = '';
      try { open(home).close(); } catch (error) { code = String((error as { code?: unknown }).code); }
      expect(code).toStartWith('SQLITE_CORRUPT');
      expect(listBackups(home)).toHaveLength(1);
    }
    const copy = new Database(join(home, 'backups', listBackups(home)[0]!.name), { readonly: true });
    expect(copy.query('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' });
    copy.close();
  } finally {
    cleanup();
  }
});

test.skipIf(process.platform === 'win32')('a copy that cannot be deleted does not hide why the upgrade failed', () => {
  const { home, cleanup } = temporaryHome();
  const folder = join(home, 'backups');
  try {
    open(home).close();
    const path = databasePath(home);
    const db = new Database(path);
    db.run('PRAGMA user_version = 22');
    let copy = '';
    db.close();
    expect(() => openDatabase(path, undefined, () => { copy = backUpDatabase(home)!; chmodSync(folder, 0o500); return copy; })).toThrow('facts');
    expect(listBackups(home)).toHaveLength(1);
  } finally {
    chmodSync(folder, 0o700);
    cleanup();
  }
});

test('of two equal copies only the newer one has a reason to go', () => {
  const { home, cleanup } = temporaryHome();
  try {
    open(home).close();
    const older = backUpDatabase(home, new Date('2026-12-24T01:00:00.000Z'))!;
    expect(hasTwin(older)).toBe(false);
    const newer = backUpDatabase(home, new Date('2026-12-24T01:00:00.001Z'))!;
    expect(readFileSync(newer).equals(readFileSync(older))).toBe(true);
    expect(hasTwin(newer)).toBe(true);
    expect(hasTwin(older)).toBe(false);
    writeFileSync(older, Buffer.alloc(readFileSync(newer).length));
    expect(hasTwin(newer)).toBe(false);
  } finally {
    cleanup();
  }
});
