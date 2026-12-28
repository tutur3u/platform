import { Database } from 'bun:sqlite';
import { expect, test } from 'bun:test';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { backUpDatabase, pruneUpgradeBackups, restoreUpgradeDatabase } from '../src/db/upgrade-backup';
import { databasePath } from '../src/paths';
import { temporaryHome } from './helpers';

test('upgrade snapshots include WAL writes and restore without replaying old sidecars', () => {
  const { home, cleanup } = temporaryHome();
  const path = databasePath(home);
  const db = new Database(path);
  try {
    db.exec('PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0; CREATE TABLE notes (text TEXT);');
    db.run('INSERT INTO notes VALUES (?)', ['before upgrade']);
    expect(existsSync(`${path}-wal`)).toBe(true);
    const backup = backUpDatabase(home)!;
    expect(statSync(backup).mode & 0o777).toBe(0o600);
    expect(statSync(join(home, 'backups')).mode & 0o777).toBe(0o700);

    db.run('UPDATE notes SET text = ?', ['during migration']);
    db.close();
    writeFileSync(`${path}-wal`, 'obsolete');
    writeFileSync(`${path}-shm`, 'obsolete');
    restoreUpgradeDatabase(home, backup);
    expect(existsSync(`${path}-wal`)).toBe(false);
    expect(existsSync(`${path}-shm`)).toBe(false);

    const restored = new Database(path, { readonly: true });
    try {
      expect(restored.query('SELECT text FROM notes').get()).toEqual({ text: 'before upgrade' });
    } finally {
      restored.close();
    }
  } finally {
    db.close();
    cleanup();
  }
});

test('the upgrade keeps five snapshots and leaves other files alone', () => {
  const { home, cleanup } = temporaryHome();
  try {
    const db = new Database(databasePath(home));
    db.close();
    const backups = Array.from({ length: 6 }, (_, i) => backUpDatabase(home, new Date(i * 1000))!);
    const folder = join(home, 'backups');
    writeFileSync(join(folder, 'manual.db'), '');
    pruneUpgradeBackups(home, backups[5]!);
    expect(readdirSync(folder)).toHaveLength(6);
    expect(existsSync(backups[0]!)).toBe(false);
    expect(existsSync(backups[5]!)).toBe(true);
    expect(existsSync(join(folder, 'manual.db'))).toBe(true);
  } finally {
    cleanup();
  }
});

test('a failed restore rename returns all sidecars intact', () => {
  const { home, cleanup } = temporaryHome();
  try {
    const path = databasePath(home);
    const backup = join(home, 'source.db');
    new Database(backup, { create: true }).close();
    mkdirSync(path);
    const suffixes = ['-wal', '-shm', '-journal'];
    for (const suffix of suffixes) writeFileSync(path + suffix, 'original' + suffix);
    expect(() => restoreUpgradeDatabase(home, backup)).toThrow();
    for (const suffix of suffixes) expect(readFileSync(path + suffix, 'utf8')).toBe('original' + suffix);
    expect(existsSync(join(home, '.restore-pending'))).toBe(false);
  } finally { cleanup(); }
});
