import { randomBytes } from 'node:crypto';
import { dlopen, ptr } from 'bun:ffi';
import { closeSync, fsyncSync, openSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { tokenPath } from '../paths';

/** The file system calls `writePrivateFile` makes. Tests replace them to see their order. */
export const privateFileSystem = { openSync, writeFileSync, fsyncSync, closeSync, renameSync, rmSync };

// Windows cannot fsync a directory descriptor. Keep the file flush and
// require the same-volume replacement itself to use write-through.
function replaceWindowsFile(from: string, to: string) {
  const kernel = dlopen('kernel32.dll', {
    MoveFileExW: { args: ['ptr', 'ptr', 'u32'], returns: 'i32' },
  });
  try {
    const source = Buffer.from(from + '\0', 'utf16le');
    const target = Buffer.from(to + '\0', 'utf16le');
    const replaceExisting = 1, writeThrough = 8;
    if (!kernel.symbols.MoveFileExW(ptr(source), ptr(target), replaceExisting | writeThrough)) {
      throw new Error('Windows could not replace a private Lumen file.');
    }
  } finally {
    kernel.close();
  }
}

/**
 * Writes a file only the owner can read, replacing any earlier one atomically. The new
 * content is flushed (fsync) before the rename, and the folder after it, before this
 * returns (on Windows the rename uses write-through instead of a folder flush).
 * After a crash of Lumen or of the system, the file holds the old content or the
 * new one, and of two writes made one after the other (the record of removals, then the
 * key generations), the second is never on disk without the first. On Linux the flush
 * also covers a power loss. On macOS it does not: fsync hands the data to the drive
 * without emptying the drive's own cache (that takes F_FULLFSYNC, which Bun's fsyncSync
 * does not use). A flush that fails, of the file or of its folder, raises, so the write
 * is reported as failed and never taken as done.
 */
export function writePrivateFile(path: string, content: string) {
  const fs = privateFileSystem;
  const temporary = `${path}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    const file = fs.openSync(temporary, 'wx', 0o600);
    try {
      fs.writeFileSync(file, content);
      fs.fsyncSync(file);
    } finally {
      fs.closeSync(file);
    }
    if (process.platform === 'win32') return replaceWindowsFile(temporary, path);
    fs.renameSync(temporary, path);
    const folder = fs.openSync(dirname(path), 'r');
    try {
      fs.fsyncSync(folder);
    } finally {
      fs.closeSync(folder);
    }
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

/**
 * A new secret for each start. The browser must present it on every API call,
 * so other websites and other users of this computer cannot drive Lumen.
 */
export const newSessionToken = () => randomBytes(32).toString('base64url');

export function saveSessionToken(home: string, token: string) {
  writePrivateFile(tokenPath(home), token);
}
