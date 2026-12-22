import { Database } from 'bun:sqlite';
import { constants, chmodSync, closeSync, copyFileSync, fsyncSync, linkSync, lstatSync, mkdtempSync, openSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import { LumenError } from '../errors';
import { databasePath, ensurePrivateDir } from '../paths';

const BACKUP_NAME = /^lumen-\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z\.db$/;

function statIfPresent(path: string) {
  try {
    return lstatSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

function flush(path: string) {
  const file = openSync(path, 'r');
  try {
    fsyncSync(file);
  } finally {
    closeSync(file);
  }
}

export const backupsPath = (home: string) => join(home, 'backups');

export function listBackups(home: string) {
  const folder = backupsPath(home);
  const info = statIfPresent(folder);
  if (!info) return [];
  if (!info.isDirectory()) throw new LumenError('upgrade_backup', 500, 'The Lumen backups folder must be a directory.');
  return readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isFile() && BACKUP_NAME.test(entry.name))
    .flatMap(({ name }) => {
      const file = statIfPresent(join(folder, name));
      if (!file?.isFile()) return [];
      const createdAt = Date.parse(name.slice('lumen-'.length, -'.db'.length));
      return Number.isFinite(createdAt) ? [{ name, size: file.size, createdAt }] : [];
    })
    .sort((a, b) => b.createdAt - a.createdAt);
}

export function backUpDatabase(home: string, now = new Date()) {
  const path = databasePath(home);
  const source = statIfPresent(path);
  if (!source) return null;
  if (!source.isFile()) throw new LumenError('upgrade_database', 500, 'The Lumen database must be a regular file.');

  const folder = backupsPath(home);
  if (statIfPresent(folder)?.isDirectory() === false) {
    throw new LumenError('upgrade_backup', 500, 'The Lumen backups folder must be a directory.');
  }
  ensurePrivateDir(folder);
  const scratch = mkdtempSync(join(folder, '.backup-'));
  const temporary = join(scratch, 'snapshot.db');

  try {
    // Open without Lumen's migration code. SQLite takes a consistent snapshot,
    // including committed writes still in the WAL.
    const db = new Database(path, { readonly: true });
    try {
      db.run('PRAGMA busy_timeout = 5000');
      db.run('VACUUM INTO ?', [temporary]);
    } finally {
      db.close();
    }
    chmodSync(temporary, 0o600);
    flush(temporary);
    const backup = publishBackup(folder, temporary, now.getTime());
    flush(folder);
    flush(home);
    return backup;
  } finally {
    rmSync(scratch, { recursive: true });
  }
}

function publishBackup(folder: string, temporary: string, timestamp: number) {
  for (let offset = 0; offset < 1000; offset += 1) {
    const name = `lumen-${new Date(timestamp + offset).toISOString()}.db`;
    const backup = join(folder, name);
    try {
      linkSync(temporary, backup);
      return backup;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
  throw new LumenError('upgrade_backup', 500);
}

export function pruneUpgradeBackups(home: string, keep: string) {
  const old = listBackups(home).filter(({ name }) => name !== basename(keep)).slice(4);
  for (const { name } of old) rmSync(join(backupsPath(home), name), { force: true });
}

export function restoreUpgradeDatabase(home: string, backup: string | null) {
  const path = databasePath(home);
  const scratch = mkdtempSync(join(home, '.restore-'));
  const temporary = join(scratch, 'snapshot.db');
  try {
    if (backup) {
      copyFileSync(backup, temporary, constants.COPYFILE_EXCL);
      chmodSync(temporary, 0o600);
      flush(temporary);
    }
    // The migration process has exited and Lumen is stopped. These sidecars
    // belong to the file being replaced and must not be replayed on the copy.
    rmSync(`${path}-wal`, { force: true });
    rmSync(`${path}-shm`, { force: true });
    if (backup) renameSync(temporary, path);
    else rmSync(path, { force: true });
    flush(home);
  } finally {
    rmSync(scratch, { recursive: true });
  }
}
