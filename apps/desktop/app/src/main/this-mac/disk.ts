import {
  chmodSync,
  closeSync,
  constants,
  copyFileSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname } from 'node:path';

/**
 * Careful file work for data that exists nowhere else. Everything here throws
 * on trouble; only a clear "not there" counts as missing.
 */
export function isThere(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

/** Names in a folder; none if the folder is not there. */
export function namesIn(folder: string): string[] {
  return isThere(folder) ? readdirSync(folder).sort() : [];
}

/**
 * A whole file, or undefined if it has more than `limit` bytes. The size is
 * that of the open file, so another one can't take its place before the read.
 */
export function readWithin(path: string, limit: number): Buffer | undefined {
  const file = openSync(path, 'r');
  try {
    return fstatSync(file).size > limit ? undefined : readFileSync(file);
  } finally {
    closeSync(file);
  }
}

/** Out of the drive's own memory too: Node uses F_FULLFSYNC on a Mac. */
export function flush(path: string): void {
  const file = openSync(path, 'r');
  try {
    fsyncSync(file);
  } finally {
    closeSync(file);
  }
}

/** For this macOS user only, whatever the umask says. */
export function makeFolder(path: string): void {
  if (isThere(path)) return;
  mkdirSync(path, { mode: 0o700 });
  chmodSync(path, 0o700);
  flush(dirname(path));
}

/**
 * The file holds the old or the new content, never half of it. If `check`
 * throws, the old one stays.
 */
export function writeWhole(
  path: string,
  content: string | Buffer,
  partial = `${path}.partial`,
  check?: (partial: string) => void
): void {
  rmSync(partial, { force: true });
  writeFileSync(partial, content, { mode: 0o600, flag: 'wx' });
  chmodSync(partial, 0o600);
  flush(partial);
  check?.(partial);
  renameSync(partial, path);
  flush(dirname(path));
}

/** On a Mac's own disk this takes no extra space. */
export function duplicate(from: string, to: string): void {
  copyFileSync(from, to, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
  chmodSync(to, 0o600);
}

/** Moves a file, but never onto another one. */
export function moveNew(from: string, to: string): void {
  if (isThere(to)) throw new Error('A file with this name is already there');
  renameSync(from, to);
}

export function remove(path: string): void {
  if (!isThere(path)) return;
  rmSync(path, { recursive: true });
  flush(dirname(path));
}

/** The newest date among some files; those that are gone don't count. */
export function newestDate(paths: string[]): number {
  const dates = paths.filter(isThere).map((path) => statSync(path).mtimeMs);
  return Math.max(0, ...dates);
}
