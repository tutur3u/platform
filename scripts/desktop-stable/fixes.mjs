// The fixes that this release has and its commit of main doesn't. Main has moved
// on since, so they are one patch here. It is reviewed with the tools, and the
// tree of the result is pinned: any other base, patch or file stops the build.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { APP_TREE, assertAppTree, BASE_TREE } from './source-pin.mjs';

const APP = 'apps/desktop/app';
export const FIXES = join(import.meta.dirname, 'app-fixes.patch');

/** What an approval and the receipt say about them. */
export const fixesNow = () => ({
  sha256: createHash('sha256').update(readFileSync(FIXES)).digest('hex'),
  app_tree: APP_TREE,
});

/** Settings of this computer may change neither a file nor its sum. */
const env = {
  PATH: process.env.PATH,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
};

/** What Git calls the app in this folder, which belongs to no repository. */
export function treeOf(folder) {
  const store = mkdtempSync(join(tmpdir(), 'stable-tree-'));
  try {
    const git = (...args) =>
      execFileSync(
        'git',
        ['--git-dir', store, '--work-tree', folder, ...args],
        {
          cwd: folder,
          encoding: 'utf8',
          env,
        }
      ).trim();
    git('init', '--quiet');
    git('add', '--force', '--', APP);
    return git('rev-parse', `${git('write-tree')}:${APP}`);
  } finally {
    rmSync(store, { recursive: true, force: true });
  }
}

export function applyFixes(folder, patch = FIXES) {
  if (treeOf(folder) !== BASE_TREE)
    throw new Error('The copied app differs from the pinned commit');
  execFileSync('git', ['apply', `--include=${APP}/*`, patch], {
    cwd: folder,
    // Or Git would look for a repository above this folder.
    env: { ...env, GIT_CEILING_DIRECTORIES: join(folder, '..') },
    stdio: 'pipe',
  });
  assertAppTree(treeOf(folder));
}
