import { execFileSync } from 'node:child_process';

/** The app approved for this Stable release, before applying its public identity. */
export const APP_TREE = '03994002483671db8fe2d53ac2e78e5a1f98e87b';

export function assertAppTree(tree) {
  if (tree !== APP_TREE)
    throw new Error('The app tree differs from the reviewed Stable source');
}

export function assertSource(folder, source) {
  const git = (...args) =>
    execFileSync('git', ['-C', folder, ...args], { encoding: 'utf8' }).trim();
  if (!/^[0-9a-f]{40}$/u.test(source) || git('rev-parse', 'HEAD') !== source)
    throw new Error('The checkout is not the requested commit');
  assertAppTree(git('rev-parse', 'HEAD:apps/desktop/app'));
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

export function assertProvenance(info, source) {
  if (info.TuturuuuSourceCommit !== source || info.TuturuuuAppTree !== APP_TREE)
    throw new Error('The packaged app differs from the reviewed Stable source');
}
