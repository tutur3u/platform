import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { link, lstat, mkdir, open, rename, unlink } from 'node:fs/promises';
import { dirname, relative, resolve, sep } from 'node:path';
import {
  acquireUpgradeLock,
  UpgradeLockRepairRequiredError,
} from '../devbox-upgrade-lock';

function localPath(path: string) {
  const absolute = resolve(path);
  if (process.platform === 'darwin' && /^\/(?:tmp|var)(?:\/|$)/u.test(absolute))
    return `/private${absolute}`;
  return absolute;
}

function contains(root: string, child: string) {
  const childPath = relative(root, child);
  return (
    childPath === '' ||
    (childPath !== '..' && !childPath.startsWith(`..${sep}`))
  );
}

export async function privateDirectory(
  home: string,
  directory: string,
  create = false
) {
  const base = localPath(home);
  const leaf = localPath(directory);
  if (!contains(base, leaf))
    throw new Error('EduFest state is outside the CLI home.');
  const chain: string[] = [];
  for (let path = leaf; path !== dirname(path); path = dirname(path))
    chain.unshift(path);
  for (const path of chain) {
    let info = await lstat(path).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (!info) {
      if (!create) return false;
      await mkdir(path, { mode: 0o700 }).catch(
        (error: NodeJS.ErrnoException) => {
          if (error.code !== 'EEXIST') throw error;
        }
      );
      info = await lstat(path);
    }
    const privatePath = contains(base, path);
    const owned =
      info.uid === process.getuid?.() || (!privatePath && info.uid === 0);
    const stickySystemAncestor =
      !privatePath && info.uid === 0 && (info.mode & 0o1000) !== 0;
    if (info.isSymbolicLink())
      throw new Error('EduFest state directories must not be symbolic links.');
    if (
      !info.isDirectory() ||
      !owned ||
      ((info.mode & 0o022) !== 0 && !stickySystemAncestor)
    )
      throw new Error('EduFest state directories must be owner-controlled.');
  }
  return true;
}

export async function withPrivateLock<T>(
  home: string,
  name: string,
  action: () => Promise<T>
) {
  await privateDirectory(home, home, true);
  const lock = resolve(home, name);
  for (let attempt = 0; attempt < 40; attempt++) {
    await privateDirectory(home, lock);
    await privateDirectory(home, `${lock}.reclaim`);
    try {
      const release = await acquireUpgradeLock(lock);
      if (release) {
        try {
          return await action();
        } finally {
          await release();
        }
      }
    } catch (error) {
      if (error instanceof UpgradeLockRepairRequiredError)
        throw new Error('The EduFest state lock needs repair before retrying.');
      throw error;
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('The EduFest state is busy. Retry the command.');
}

export async function readPrivateFile(filename: string, label: string) {
  try {
    const file = await open(
      filename,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
    );
    try {
      const info = await file.stat();
      if (
        !info.isFile() ||
        info.uid !== process.getuid?.() ||
        (info.mode & 0o077) !== 0
      )
        throw new Error(
          `${label} must be owned by the current user and private (0600).`
        );
      return await file.readFile('utf8');
    } finally {
      await file.close();
    }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return;
    if (code === 'ELOOP')
      throw new Error(`${label} must not be a symbolic link.`);
    throw error;
  }
}

/** A reader sees a complete private file after an atomic replacement or insertion. */
export async function writePrivateFile(
  filename: string,
  content: string,
  mode: 'replace' | 'insert' = 'replace'
) {
  const temporary = `${filename}.${randomUUID()}.tmp`;
  const file = await open(temporary, 'wx', 0o600);
  try {
    try {
      await file.writeFile(content);
      await file.sync();
    } finally {
      await file.close();
    }
    if (mode === 'insert') await link(temporary, filename);
    else await rename(temporary, filename);
  } finally {
    await unlink(temporary).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
  }
}
