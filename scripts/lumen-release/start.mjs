import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const MAIN = 'https://github.com/tutur3u/platform.git';

/** Stops a run before it builds, unless it was started for the newest commit on main. */
export function checkStart({ expected, tested, commit, main }) {
  if (!/^[0-9a-f]{40}$/u.test(expected ?? ''))
    throw new Error('Pass the full SHA of the commit');
  if (!/^[0-9a-f]{64}$/u.test(tested ?? ''))
    throw new Error('Pass the SHA-256 of the tested Mac program');
  if (commit !== expected) throw new Error('The run has another commit');
  if (main !== `${expected}\trefs/heads/main\n`)
    throw new Error('The commit is not the head of main');
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
)
  checkStart({
    expected: process.env.LUMEN_EXPECTED_SHA,
    tested: process.env.LUMEN_TESTED_SHA256,
    commit: process.env.GITHUB_SHA,
    main: execFileSync('git', ['ls-remote', MAIN, 'refs/heads/main'], {
      encoding: 'utf8',
      timeout: 60000,
    }),
  });
