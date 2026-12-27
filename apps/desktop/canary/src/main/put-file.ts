import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  closeSync,
  linkSync,
  lstatSync,
  openSync,
  renameSync,
  rmSync,
} from 'node:fs';

/** A place for a file, and what lay there when the person chose it. */
export type Place = { path: string; before: string | null };

/** Tells one file from another, and from itself after a change. Null: none. */
function whatIsAt(path: string): string | null {
  try {
    const file = lstatSync(path, { bigint: true });
    return [file.dev, file.ino, file.size, file.mtimeNs].join(' ');
  } catch (error) {
    const code = codeOf(error);
    return code === 'ENOENT' ? null : `unknown ${code}`;
  }
}
const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code;

export const placeAt = (path: string): Place => ({
  path,
  before: whatIsAt(path),
});

/** Some disks know no second name for a file. */
const NO_LINKS = new Set(['ENOTSUP', 'EOPNOTSUPP', 'EPERM', 'ENOSYS']);

/** Gives a file its name only if that is still free. */
function takeFreeName(from: string, path: string): boolean {
  try {
    linkSync(from, path);
    return true;
  } catch (error) {
    const code = codeOf(error) ?? '';
    if (code === 'EEXIST') return false;
    if (!NO_LINKS.has(code)) throw error;
  }
  try {
    closeSync(openSync(path, 'wx'));
  } catch (error) {
    if (codeOf(error) === 'EEXIST') return false;
    throw error;
  }
  const own = whatIsAt(path);
  try {
    renameSync(from, path);
    return true;
  } catch (error) {
    // Nothing but the empty file from above.
    if (whatIsAt(path) === own) rmSync(path, { force: true });
    throw error;
  }
}

/** Replaces only what the person saw there. False: it is another file now. */
function takeName(from: string, { path, before }: Place): boolean {
  const now = whatIsAt(path);
  if (now === null) return takeFreeName(from, path);
  if (now !== before) return false;
  renameSync(from, path);
  return true;
}

const run = (file: string, ...args: string[]) =>
  new Promise<string>((resolve, reject) => {
    execFile(file, args, (error, out, said) =>
      error
        ? reject(Object.assign(error, { said: String(said) }))
        : resolve(String(out).trim())
    );
  });

const MARK = 'com.apple.quarantine';
/** The mark of macOS for a file from the internet, or null. */
async function markOf(path: string): Promise<string | null> {
  if (process.platform !== 'darwin') return null;
  try {
    return await run('/usr/bin/xattr', '-p', MARK, path);
  } catch (error) {
    const { said } = error as { said?: string };
    if (said?.includes('No such xattr')) return null;
    throw error;
  }
}
/** It says "downloaded", and not that somebody has already allowed it. */
const isDownload = (mark: string | null) =>
  mark !== null && (Number.parseInt(mark, 16) & 0x41) === 0x01;

/** A disk may drop the mark or change it. Without it, nothing is saved. */
async function keepMark(from: string, copy: string): Promise<void> {
  const mark = await markOf(from);
  if (mark === null || isDownload(await markOf(copy))) return;
  await run('/usr/bin/xattr', '-w', MARK, mark, copy);
  if (!isDownload(await markOf(copy)))
    throw new Error('The copy is not marked as a download');
}

/**
 * Moves a file to its place, because Node's copy would lose the mark of a
 * download. False if another file is there now, which then stays as it is.
 */
export async function putFile(held: string, place: Place): Promise<boolean> {
  try {
    return takeName(held, place);
  } catch (error) {
    if (codeOf(error) !== 'EXDEV') throw error;
  }
  // Another disk. The older file stays until the new one is whole.
  const partial = `${place.path}.${randomUUID()}.partial`;
  try {
    // Some disks keep no rights or times. Only the content has to be the same.
    await run('/bin/cp', '-p', held, partial).catch(() =>
      run('/usr/bin/cmp', '-s', held, partial)
    );
    await keepMark(held, partial);
    return takeName(partial, place);
  } finally {
    rmSync(partial, { force: true });
  }
}
