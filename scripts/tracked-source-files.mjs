import { execFileSync } from 'node:child_process';
import { lstatSync } from 'node:fs';
import path from 'node:path';

/**
 * Tracked files under the given repository directories, for inventory guards
 * that pin what the repository contains. Reading the git index instead of
 * walking the filesystem keeps ignored build output (.open-next, .vinext,
 * .cloudflare, build, out) and other agents' untracked work in a shared
 * checkout out of the inventory. Only regular files are listed, as a directory
 * walk would: a tracked symlink, a tracked file deleted from the working tree
 * and any path with a segment in `skipDirectories` are left out.
 */
export function trackedFiles(root, directories, skipDirectories = []) {
  const skipped = new Set(skipDirectories);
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
        lstatSync(path.join(root, file), { throwIfNoEntry: false })?.isFile()
    )
    .sort();
}
