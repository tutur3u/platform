// What Git calls the app in a folder that belongs to no repository. The copy
// that becomes the release has to be exactly the app of the pinned commit.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const APP = 'apps/desktop/app';
/** Settings of this computer may change neither a file nor its sum. */
const env = {
  PATH: process.env.PATH,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
};

export function treeOf(folder) {
  const store = mkdtempSync(join(tmpdir(), 'stable-tree-'));
  try {
    const git = (...args) =>
      execFileSync(
        'git',
        ['--git-dir', store, '--work-tree', folder, ...args],
        { cwd: folder, encoding: 'utf8', env }
      ).trim();
    git('init', '--quiet');
    git('add', '--force', '--', APP);
    return git('rev-parse', `${git('write-tree')}:${APP}`);
  } finally {
    rmSync(store, { recursive: true, force: true });
  }
}
