// Lumen for the Windows app: 0.7.3 from main with one patch. Every result is pinned.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync } from 'node:fs';
import { basename, join } from 'node:path';

const LUMEN = 'apps/lumen/app';
const PAGES = 'apps/desktop/app/pages';
const CHECK = 'scripts/desktop-targets/windows-programs';
const patch = join(import.meta.dirname, 'windows-lumen.patch');
export const windowsLumen = {
  /** The commit of main with Lumen 0.7.3, and its Lumen folder. */
  source: '69340a2706803aff778bae1cf656f789d4f2bf17',
  sourceTree: 'fa9f5a5b0b14fdac27c71cdab4ae22c36b68f76f',
  /** What the patch makes of it. The commit exists only in the build. */
  commit: 'afe27df2df0220515a20ecf683655a9e87f1b4f7',
  tree: '57f97e4723f49ede6a4e16061607be1f0a77eed5',
  runtimeSha256:
    '59e2daf4b1b8b312d5d1f5e59708c749efea1a217cafeef93ff51a0808b08495',
  /** The commit of main whose check starts the programs, and that check. */
  check: '0f1a480ae17b96efdd7a22ca1f72402e30ff5dba',
  checkTree: '4a97d60aa1d549f9d18a6744739c96cd0e3bf4f1',
};
const pages = {
  'src/desktop/windows-runtime.ts': 'de6fde176eabc2b7f9134d5f2189eb36f95c8984',
  'src/local-ai/runtime-install.ts': 'f198cb36387d4a5a47ef8dbf5201f5d2c61964d1',
  'src/system-programs.ts': 'a120a50c77c83f9905ee445ba124501c422da883',
};
const who = { NAME: 'vhpx', EMAIL: 'contact@vohoangphuc.com' };
const at = '2027-01-01T00:00:00Z';
/** Settings of this computer may change neither a file nor its sum. */
const plain = {
  ...process.env,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
};
const runner =
  (program) =>
  (cwd, env, ...args) =>
    execFileSync(program, args, {
      cwd,
      encoding: 'utf8',
      env: { ...plain, ...env },
      timeout: 240000,
    }).trim();

/** Prepares the checked out Lumen. */
export function prepareLumen(gitProgram, root) {
  const git = runner(gitProgram);
  assert.equal(git(root, {}, 'rev-parse', 'HEAD'), windowsLumen.source);
  assert.equal(
    git(root, {}, 'rev-parse', 'HEAD:' + LUMEN),
    windowsLumen.sourceTree
  );
  assert.equal(
    git(root, {}, 'status', '--porcelain', '--untracked-files=all'),
    ''
  );
  git(root, {}, 'apply', '--index', `--include=${LUMEN}/*`, patch);
  const env = {};
  for (const role of ['AUTHOR', 'COMMITTER']) {
    for (const key of ['NAME', 'EMAIL']) env[`GIT_${role}_${key}`] = who[key];
    env[`GIT_${role}_DATE`] = at;
  }
  git(
    root,
    env,
    'commit',
    '-q',
    '--no-verify',
    '-m',
    'Lumen 0.7.3 for Windows'
  );
  assert.equal(git(root, {}, 'rev-parse', 'HEAD:' + LUMEN), windowsLumen.tree);
  assert.equal(git(root, {}, 'rev-parse', 'HEAD'), windowsLumen.commit);
}

/** Prepares the pages of the app in the same way. */
export function preparePages(gitProgram, folder) {
  const git = runner(gitProgram);
  // Or Git would look for a repository above this folder.
  const env = { GIT_CEILING_DIRECTORIES: join(folder, '..') };
  git(folder, env, 'apply', `--include=${PAGES}/*`, patch);
  for (const [file, blob] of Object.entries(pages))
    assert.equal(
      git(folder, env, 'hash-object', '--no-filters', join(PAGES, file)),
      blob,
      file
    );
}

/** Runs main's own check of program starts on the prepared Lumen. */
export function checkStarts({ gitProgram, bun, root, work }) {
  const git = runner(gitProgram);
  const place = join(work, 'starts');
  const temp = join(work, 'starts-temp');
  mkdirSync(place);
  mkdirSync(temp);
  const { check, checkTree } = windowsLumen;
  git(place, {}, 'init', '-q');
  git(place, {}, 'config', 'core.autocrlf', 'false');
  git(place, {}, 'config', 'core.longpaths', 'true');
  const url = 'https://github.com/tutur3u/platform.git';
  git(place, {}, 'remote', 'add', 'origin', url);
  git(place, {}, 'fetch', '--depth=1', '--filter=blob:none', 'origin', check);
  git(place, {}, 'sparse-checkout', 'set', '--no-cone', `/${CHECK}/`);
  git(place, {}, 'checkout', '-q', '--detach', check);
  assert.equal(git(place, {}, 'rev-parse', 'HEAD:' + CHECK), checkTree);
  cpSync(join(root, LUMEN), join(place, LUMEN), {
    recursive: true,
    verbatimSymlinks: true,
    filter: (file) => !['node_modules', 'dist'].includes(basename(file)),
  });
  const programs = join(temp, 'programs');
  const run = (file, ...args) =>
    execFileSync(bun, [join(CHECK, file), ...args], {
      cwd: place,
      env: { ...process.env, RUNNER_TEMP: temp },
      stdio: 'inherit',
      timeout: 600000,
    });
  run('build.ts', programs);
  for (const kind of ['plain', 'app']) run('run.ts', kind, programs);
}
