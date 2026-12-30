import { execFileSync } from 'node:child_process';

/** The app in the named commit of main, which passed the four gates there. */
export const BASE_TREE = '03994002483671db8fe2d53ac2e78e5a1f98e87b';
/** That app with `app-fixes.patch`: what is approved, before its public identity. */
export const APP_TREE = 'e9c55586449406ab522edf3abc2a723b5e3a29af';

export function assertAppTree(tree) {
  if (tree !== APP_TREE)
    throw new Error('The app tree differs from the reviewed Stable source');
}

export function assertSource(folder, source) {
  const git = (...args) =>
    execFileSync('git', ['-C', folder, ...args], { encoding: 'utf8' }).trim();
  if (!/^[0-9a-f]{40}$/u.test(source) || git('rev-parse', 'HEAD') !== source)
    throw new Error('The checkout is not the requested commit');
  if (git('rev-parse', 'HEAD:apps/desktop/app') !== BASE_TREE)
    throw new Error('The app tree differs from the pinned commit');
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
