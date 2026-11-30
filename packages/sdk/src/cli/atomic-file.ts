import { randomUUID } from 'node:crypto';
import {
  closeSync,
  constants,
  fchmodSync,
  lstatSync,
  openSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { lstat, mkdir, open, rename, rm } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';

export interface ParentIdentity {
  dev: number;
  ino: number;
}

async function assertParentIdentity(parent: string, expected: ParentIdentity) {
  const handle = await open(
    parent,
    constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW
  ).catch(() => {
    throw new Error('Atomic file parent changed during the write');
  });
  try {
    const info = await handle.stat();
    if (info.dev !== expected.dev || info.ino !== expected.ino)
      throw new Error('Atomic file parent changed during the write');
  } finally {
    await handle.close();
  }
}

/** Write a complete file beside its destination, then atomically replace it. */
export async function writeFileAtomically(
  path: string,
  contents: string,
  options: {
    mode?: number;
    createDirectory?: boolean;
    directoryMode?: number;
    /**
     * Identity of the directory the caller verified. The write refuses to
     * proceed, and removes its own temporary file, when the parent path no
     * longer resolves to this inode before or after the rename.
     */
    parentIdentity?: ParentIdentity;
  } = {}
) {
  const target = resolve(path);
  const parent = dirname(target);
  const expected = options.parentIdentity;
  if (expected && options.createDirectory)
    throw new Error('A verified parent cannot be created implicitly');
  if (options.createDirectory)
    await mkdir(parent, {
      mode: options.directoryMode,
      recursive: true,
    });

  const info = await lstat(target).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  });
  if (info && !info.isFile())
    throw new Error('Atomic file target must be a regular file');

  const mode = options.mode ?? (info ? info.mode & 0o777 : 0o666);
  const temporary = resolve(
    parent,
    `.${basename(target)}.${process.pid}.${randomUUID()}.tmp`
  );
  let failed = false;
  let primaryError: unknown;
  try {
    if (expected) await assertParentIdentity(parent, expected);
    const file = await open(
      temporary,
      constants.O_WRONLY |
        constants.O_CREAT |
        constants.O_EXCL |
        constants.O_NOFOLLOW,
      mode
    );
    let written: { dev: number; ino: number };
    try {
      await file.writeFile(contents, 'utf8');
      if (info || expected) await file.chmod(mode);
      written = await file.stat();
    } finally {
      await file.close();
    }
    if (expected) {
      // The descriptor's file must be the one at the verified path before
      // the rename publishes it.
      await assertParentIdentity(parent, expected);
      const placed = await lstat(temporary);
      if (placed.dev !== written.dev || placed.ino !== written.ino)
        throw new Error('Atomic file parent changed during the write');
    }
    await rename(temporary, target);
    if (expected) {
      await assertParentIdentity(parent, expected);
      const published = await lstat(target);
      if (published.dev !== written.dev || published.ino !== written.ino)
        throw new Error('Atomic file parent changed during the write');
    }
  } catch (error) {
    failed = true;
    primaryError = error;
  }
  try {
    await rm(temporary, { force: true });
  } catch (error) {
    if (!failed) {
      failed = true;
      primaryError = error;
    }
  }
  if (failed) throw primaryError;
  return target;
}

export function writeFileAtomicallySync(path: string, contents: string) {
  const target = resolve(path);
  const parent = dirname(target);
  let info: ReturnType<typeof lstatSync> | undefined;
  try {
    info = lstatSync(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  if (info && !info.isFile())
    throw new Error('Atomic file target must be a regular file');
  const temporary = resolve(
    parent,
    `.${basename(target)}.${process.pid}.${randomUUID()}.tmp`
  );
  let fd: number | undefined;
  try {
    fd = openSync(
      temporary,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL,
      info ? Number(info.mode) & 0o777 : 0o666
    );
    writeFileSync(fd, contents, 'utf8');
    if (info) fchmodSync(fd, Number(info.mode) & 0o777);
    closeSync(fd);
    fd = undefined;
    renameSync(temporary, target);
  } catch (error) {
    if (fd !== undefined) closeSync(fd);
    try {
      unlinkSync(temporary);
    } catch (cleanupError) {
      if ((cleanupError as NodeJS.ErrnoException).code !== 'ENOENT')
        throw cleanupError;
    }
    throw error;
  }
  try {
    unlinkSync(temporary);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  return target;
}
