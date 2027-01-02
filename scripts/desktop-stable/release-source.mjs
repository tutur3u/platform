// The one commit of main that this release is built from, and the tree of the
// app in it. Both stand in `release-source.json`. While they are empty, nothing
// can be built, tried or published.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const pinned = JSON.parse(
  readFileSync(new URL('./release-source.json', import.meta.url), 'utf8')
);
export const SOURCE = pinned.commit;
/** What is approved: the app as it stands there, before its public identity. */
export const APP_TREE = pinned.tree;
const SHA = /^[a-f0-9]{40}$/u;

export function assertAppTree(tree, expected = APP_TREE) {
  if (!SHA.test(expected ?? '') || tree !== expected)
    throw new Error('The app tree differs from the reviewed Stable source');
}

export function assertSource(
  folder,
  source,
  { commit, tree } = { commit: SOURCE, tree: APP_TREE }
) {
  const git = (...args) =>
    execFileSync('git', ['-C', folder, ...args], { encoding: 'utf8' }).trim();
  if (!SHA.test(commit ?? '') || source !== commit)
    throw new Error('This is not the commit of the release');
  if (git('rev-parse', 'HEAD') !== source)
    throw new Error('The checkout is not the requested commit');
  assertAppTree(git('rev-parse', 'HEAD:apps/desktop/app'), tree);
  if (
    git(
      'status',
      '--porcelain',
      '--untracked-files=all',
      '--ignored',
      '--',
      'apps/desktop/app'
    )
  )
    throw new Error('The app checkout has local changes');
}

export function assertProvenance(info, source, tree = APP_TREE) {
  if (
    !SHA.test(tree ?? '') ||
    info.TuturuuuSourceCommit !== source ||
    info.TuturuuuAppTree !== tree
  )
    throw new Error('The packaged app differs from the reviewed Stable source');
}
