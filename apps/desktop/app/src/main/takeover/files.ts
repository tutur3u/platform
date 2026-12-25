import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  closeSync,
  constants,
  copyFileSync,
  lstatSync,
  openSync,
  readdirSync,
  readSync,
  realpathSync,
  statfsSync,
  statSync,
} from 'node:fs';
import { uptime } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { flush } from '../this-mac/disk.ts';

/** What lies at a path itself, never what a link there leads to. */
export const at = (path: string) =>
  lstatSync(path, { throwIfNoEntry: false });

export const isFolder = (path: string) => at(path)?.isDirectory() === true;
export const isFile = (path: string) => at(path)?.isFile() === true;

export function within(folder: string, path: string): boolean {
  const way = relative(folder, path);
  return way !== '..' && !way.startsWith(`..${sep}`) && !isAbsolute(way);
}

function digest(path: string): string {
  const hash = createHash('sha256');
  const part = Buffer.allocUnsafe(1 << 20);
  const file = openSync(path, 'r');
  try {
    for (let n = readSync(file, part); n > 0; n = readSync(file, part))
      hash.update(part.subarray(0, n));
  } finally {
    closeSync(file);
  }
  return hash.digest('hex');
}

/** Copies one file and reads both again. Undefined: they are not the same. */
export function twin(from: string, to: string): string | undefined {
  // On a disk that can, both share their space until one of them changes.
  copyFileSync(from, to, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
  const hash = digest(to);
  return hash === digest(from) ? hash : undefined;
}

export function flushAll(path: string): void {
  const info = lstatSync(path);
  if (info.isSymbolicLink()) return;
  if (info.isDirectory())
    for (const name of readdirSync(path)) flushAll(join(path, name));
  flush(path);
}

/**
 * Everything in a folder, also what is not copied. Any change to it, by
 * whatever program, gives another answer.
 */
export function traces(folder: string): string {
  const hash = createHash('sha256');
  const walk = (path: string) => {
    const { mode, ino, size, mtimeNs } = lstatSync(join(folder, path), {
      bigint: true,
    });
    hash.update(JSON.stringify([path, `${mode} ${ino} ${size} ${mtimeNs}`]));
    if (isFolder(join(folder, path)))
      for (const name of readdirSync(join(folder, path)).sort())
        walk(join(path, name));
  };
  walk('');
  return hash.digest('hex');
}

const APFS = 0x1a;

/** Whether files copied from one of these to the other take no space. */
const sharesSpace = (from: string, to: string) =>
  statfsSync(to).type === APFS &&
  statSync(from).dev === statSync(to).dev;

/** How many bytes are missing. Zero or less: there is room. */
export function missingSpace(
  { from, to, files, databases }: SpaceNeeded,
  free = freeBytes(to)
): number {
  // A database is copied, compared with another copy, and changed a little.
  const copied = sharesSpace(from, to) ? databases : 3 * databases + files;
  return copied + 500_000_000 - free;
}
export type SpaceNeeded = {
  from: string;
  to: string;
  /** Bytes of everything beside the databases. */
  files: number;
  databases: number;
};
function freeBytes(folder: string): number {
  const { bavail, bsize } = statfsSync(folder);
  return bavail * bsize;
}

/** Tells a folder from every other, however its path is written. */
function markOf(path: string): string | undefined {
  try {
    const { dev, ino } = statSync(path, { bigint: true });
    return `${dev} ${ino}`;
  } catch {
    return undefined;
  }
}
const plain = (path: string) => path.normalize('NFC').toLowerCase();

/** The path without links, also where its last parts are gone. */
function straight(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    const above = dirname(path);
    return above === path ? path : join(straight(above), basename(path));
  }
}

/**
 * Where `path` goes on inside `home`, with a separator in front. Undefined if it
 * lies elsewhere. A link on the way or other capital letters lead there too.
 */
export function insideOf(home: string, path: string): string | undefined {
  const mark = markOf(home);
  for (const way of [path, straight(path)])
    for (let place = way; ; place = dirname(place)) {
      const there = markOf(place);
      const same =
        there && mark ? there === mark : plain(place) === plain(home);
      if (same) return way.slice(place.length);
      if (dirname(place) === place) break;
    }
  return undefined;
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ESRCH';
  }
};

/** When a process began, to the second. NaN: nobody can say. */
function beginOf(pid: number): number {
  const { stdout } = spawnSync(
    '/bin/ps',
    ['-ww', '-o', 'lstart=', '-p', String(pid)],
    { encoding: 'utf8', env: { LC_ALL: 'C', TZ: 'UTC' }, timeout: 5_000 }
  );
  return Date.parse(`${stdout?.trim()} UTC`);
}

/** Whether the computer has started again since then, with a minute to spare. */
const isBeforeRestart = (time: number): boolean =>
  Date.now() - uptime() * 1_000 > time + 60_000;

/** No process of before a restart is left, whatever a note of it says. */
export const isOldNote = (path: string): boolean => {
  const info = at(path);
  return info !== undefined && isBeforeRestart(info.mtimeMs);
};

/**
 * Whether a lock still counts, by the rule Lumen has for its own locks. Without
 * the mark `alone`, a Lumen that its process started can go on without it. After
 * a restart the number can belong to a later process.
 */
export function isHeld(pid: number, since: number, isAlone: boolean): boolean {
  const isBefore = isBeforeRestart(since);
  if (!alive(pid)) return !isBefore && !isAlone;
  return !(isBefore && beginOf(pid) > since);
}

/**
 * Whether the process that wrote this note still runs. After a restart of the
 * computer its number can belong to another one, which began at another time.
 */
export function isRunning(pid: number, startedAt?: unknown): boolean {
  if (!alive(pid)) return false;
  if (typeof startedAt !== 'string') return true;
  const began = beginOf(pid);
  return Number.isNaN(began) || began === Date.parse(startedAt);
}
