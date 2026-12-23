import { execFileSync } from 'node:child_process';
import {
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { CHECKS, parseReceipt } from './receipt.mjs';
import { checkRuntimes, placeRuntimes, runtimeFile } from './runtimes.mjs';
import { MAC_PROGRAM, readStandalone } from './standalone.mjs';
import { ALLOWED_SKIPS, runSuite, SUITE } from './suite.mjs';

/**
 * Builds and tests the checked-out commit on this Mac and writes its receipt.
 * Every step stops at its first failure, and then there is no receipt.
 */
export async function makeReceipt(
  file,
  {
    root = resolve(import.meta.dirname, '../..'),
    system = `${process.platform} ${process.arch}`,
    run = execFileSync,
    place = placeRuntimes,
    check = checkRuntimes,
    suite = runSuite,
  } = {}
) {
  if (system !== 'darwin arm64')
    throw new Error('A receipt is made on a Mac with Apple silicon');
  const git = (...args) =>
    run('git', ['-C', root, ...args], { encoding: 'utf8' });
  const status = ['status', '--porcelain', '--untracked-files=all'];
  const commit = git('rev-parse', 'HEAD').trim();
  if (git(...status, '--ignored') !== '')
    throw new Error('Start from a fresh checkout of the commit');
  const app = join(root, 'apps/lumen/app');
  const work = await mkdtemp(join(tmpdir(), 'lumen-receipt-'));
  try {
    const cache = join(work, 'cache');
    await place(cache, join(work, 'runtimes'), run);
    const bun = join(work, 'bin/bun');
    await mkdir(dirname(bun));
    await copyFile(join(cache, runtimeFile('bun-darwin-aarch64')), bun);
    await chmod(bun, 0o755);
    // Nothing else that is installed on this Mac takes part.
    const env = {
      PATH: `${dirname(bun)}:${dirname(process.execPath)}:/usr/bin:/bin:/usr/sbin:/sbin`,
      HOME: homedir(),
      USER: process.env.USER,
      TMPDIR: process.env.TMPDIR,
      LANG: 'en_US.UTF-8',
      BUN_INSTALL_CACHE_DIR: cache,
    };
    const step = (command, ...args) =>
      run(command, args, { cwd: app, env, stdio: 'inherit' });
    step(bun, 'install', '--frozen-lockfile', '--ignore-scripts');
    step(bun, 'run', 'typecheck');
    const { passed, skipped } = await suite(bun, SUITE, {
      cwd: app,
      env,
      allowed: ALLOWED_SKIPS.mac,
    });
    step(bun, 'release/build.ts');
    await check(cache, app);
    const manifest = await readFile(join(app, 'package.json'), 'utf8');
    const built = join(app, 'dist', `v${JSON.parse(manifest).version}`);
    const { sums, version } = await readStandalone(built);
    const program = join(built, MAC_PROGRAM);
    step('/usr/bin/python3', '-I', 'release/smoke.py', program, version);
    await copyFile(program, join(app, 'desktop', MAC_PROGRAM));
    const desktop = (await readdir(join(app, 'desktop')))
      .filter((name) => /^(?:.+\.)?test\.cjs$/u.test(name))
      .map((name) => join('desktop', name));
    step(process.execPath, '--test', ...desktop.sort());
    if ((await readStandalone(built)).sums !== sums)
      throw new Error('The programs changed during the tests');
    if (git('rev-parse', 'HEAD').trim() !== commit || git(...status) !== '')
      throw new Error('The checkout changed during the tests');
    const made = new Date().toISOString();
    const receipt = JSON.stringify({
      commit,
      version,
      sums,
      passed,
      skipped: skipped.length,
      checks: CHECKS,
      made,
    });
    parseReceipt(receipt);
    await writeFile(file, `${receipt}\n`, { flag: 'wx', mode: 0o600 });
  } finally {
    await rm(work, { recursive: true });
  }
}
