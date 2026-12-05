import { execFileSync } from 'node:child_process';
import { lstatSync } from 'node:fs';
import path from 'node:path';

/**
 * Tracked files under the given repository directories, for inventory guards
 * that pin what the repository contains. Reading the git index instead of
 * walking the filesystem keeps ignored build output (.open-next, .vinext,
 * .cloudflare, build, out) and other agents' untracked work in a shared
 * checkout out of the inventory.
 *
 * Only regular files reached through real directories are listed, as a
 * directory walk would. Nothing is followed through a symlink, so a tracked
 * symlink, a file under a directory replaced by a symlink, a file under a
 * directory replaced by a regular file, a tracked file deleted from the
 * working tree and any path with a segment in `skipDirectories` are left out.
 */
export function trackedFiles(root, directories, skipDirectories = []) {
  const skipped = new Set(skipDirectories);
  const realDirectories = new Map([['.', true]]);
  const stat = (file) =>
    lstatSync(path.join(root, file), { throwIfNoEntry: false });
  // Checked from the top down, so a path is never resolved beneath a symlink
  // or a regular file.
  const realDirectory = (directory) => {
    if (!realDirectories.has(directory))
      realDirectories.set(
        directory,
        realDirectory(path.posix.dirname(directory)) &&
          stat(directory)?.isDirectory() === true
      );
    return realDirectories.get(directory);
  };
  return execFileSync(
    'git',
    ['ls-files', '--cached', '-z', '--', ...directories],
    { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }
  )
    .split('\0')
    .filter(
      (file) =>
        file &&
        !file.split('/').some((segment) => skipped.has(segment)) &&
        realDirectory(path.posix.dirname(file)) &&
        stat(file)?.isFile() === true
    )
    .sort();
}
