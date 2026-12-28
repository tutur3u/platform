import { Database } from 'bun:sqlite';
import { createHash } from 'node:crypto';
import { constants, chmodSync, closeSync, copyFileSync, fsyncSync, linkSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readSync, renameSync, rmSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { LumenError } from '../errors';
import { databasePath, ensurePrivateDir } from '../paths';

/** The newest ones. An older backup goes when a newer one is made. */
export const BACKUPS_KEPT = 5;
const BACKUP_NAME = /^lumen-(\d{4}-\d\d-\d\d)T(\d\d)([:-])(\d\d)\3(\d\d\.\d{3}Z)\.db$/;

/** The time of the backup in its name. Windows allows no colon in a file name, so it gets dashes there. */
export function backupName(timestamp: number, platform: string = process.platform) {
  const time = new Date(timestamp).toISOString();
  return `lumen-${platform === 'win32' ? time.replaceAll(':', '-') : time}.db`;
}

/** The time in a backup's name, written either way, because a data folder can move between computers. */
export function backupTime(name: string) {
  const [, day, hour, , minute, second] = BACKUP_NAME.exec(name) ?? [];
  return day ? Date.parse(`${day}T${hour}:${minute}:${second}`) : Number.NaN;
}

function statIfPresent(path: string) {
  try {
    return lstatSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

/** Windows flushes a file only through a handle that may write, and has no way to flush a folder. */
function flush(path: string) {
  const windows = process.platform === 'win32';
  if (windows && lstatSync(path).isDirectory()) return;
  const file = openSync(path, windows ? 'r+' : 'r');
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
    .filter((entry) => entry.isFile())
    .flatMap(({ name }) => {
      const createdAt = backupTime(name);
      if (!Number.isFinite(createdAt)) return [];
      const file = statIfPresent(join(folder, name));
      return file?.isFile() ? [{ name, size: file.size, createdAt }] : [];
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
  const scratch = mkdtempSync(join(folder, `.backup-${process.pid}-`));
  const temporary = join(scratch, 'snapshot.db');

  try {
    // Open without Lumen's migration code. SQLite takes a consistent snapshot,
    // including committed writes still in the WAL.
    const db = new Database(path, { readonly: true });
    try {
      db.run('PRAGMA busy_timeout = 5000');
      db.run('VACUUM INTO ?', [temporary]);
      // A migration may begin only after the snapshot can be reopened independently.
      const copy = new Database(temporary, { readonly: true });
      try {
        const format = (handle: Database) => (handle.query('PRAGMA user_version').get() as { user_version: number }).user_version;
        const result = copy.query('PRAGMA integrity_check(1)').get() as { integrity_check: string };
        if (format(copy) !== format(db) || result.integrity_check !== 'ok') throw new LumenError('upgrade_backup', 500);
      } finally { copy.close(); }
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
    const name = backupName(timestamp + offset);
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

/**
 * Whether an older backup beside this one holds exactly the same bytes. Only an older one counts: when two
 * programs try at the same moment, the first copy finds no reason to go, so one always stays.
 */
export function hasTwin(backup: string) {
  const folder = dirname(backup);
  const own = basename(backup);
  const { size } = lstatSync(backup);
  const same = readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isFile() && BACKUP_NAME.test(entry.name) && isOlder(entry.name, own) && lstatSync(join(folder, entry.name)).size === size);
  if (!same.length) return false;
  const mine = digest(backup);
  return same.some(({ name }) => digest(join(folder, name)) === mine);
}

/** By the time in the name, whichever sign stands between its parts. No two files share a whole name. */
function isOlder(name: string, own: string) {
  const [time, ownTime] = [name.replace(/[:-]/g, ''), own.replace(/[:-]/g, '')];
  return time === ownTime ? name < own : time < ownTime;
}

function digest(path: string) {
  const file = openSync(path, 'r');
  try {
    const hash = createHash('sha256');
    const part = Buffer.allocUnsafe(1 << 20);
    for (let read = readSync(file, part); read; read = readSync(file, part)) hash.update(part.subarray(0, read));
    return hash.digest('hex');
  } finally {
    closeSync(file);
  }
}

/** A process that was killed while it copied the database leaves the copy behind. One still running keeps its own. */
export function clearLeftovers(home: string) {
  for (const [folder, kind] of [[backupsPath(home), 'backup'], [home, 'restore']] as const) {
    if (!statIfPresent(folder)?.isDirectory()) continue;
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      // Versions before this did not put their process in the name.
      const [found, pid] = entry.isDirectory() ? new RegExp(`^\\.${kind}-(?:(\\d+)-)?[A-Za-z0-9_]{6}$`).exec(entry.name) ?? [] : [];
      if (found && !(pid && Number(pid) !== process.pid && running(Number(pid)))) rmSync(join(folder, entry.name), { recursive: true, force: true });
    }
  }
}

function running(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

export function pruneUpgradeBackups(home: string, keep: string) {
  const old = listBackups(home).filter(({ name }) => name !== basename(keep)).slice(BACKUPS_KEPT - 1);
  for (const { name } of old) rmSync(join(backupsPath(home), name), { force: true });
}

export function restoreUpgradeDatabase(home: string, backup: string | null) {
  const path = databasePath(home);
  const scratch = join(home, '.restore-pending');
  mkdirSync(scratch, { mode: 0o700 });
  let keep = false;
  const temporary = join(scratch, 'snapshot.db');
  try {
    if (backup) {
      copyFileSync(backup, temporary, constants.COPYFILE_EXCL);
      chmodSync(temporary, 0o600);
      flush(temporary);
    }
    // The migration process has exited and Lumen is stopped. These sidecars
    // belong to the file being replaced and must not be replayed on the copy.
    const moved: string[] = [];
    try {
      for (const suffix of ['-wal', '-shm', '-journal']) {
        if (!statIfPresent(path + suffix)) continue;
        renameSync(path + suffix, join(scratch, suffix));
        moved.push(suffix);
      }
      flush(scratch);
      flush(home);
      if (backup) renameSync(temporary, path);
      else rmSync(path, { force: true });
    } catch (error) {
      keep = true;
      for (const suffix of moved.reverse()) renameSync(join(scratch, suffix), path + suffix);
      flush(home);
      keep = false;
      throw error;
    }
    flush(home);
  } finally {
    if (!keep) rmSync(scratch, { recursive: true });
  }
}
