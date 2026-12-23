import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { parseReceipt } from './receipt.mjs';

const REPOSITORY = 'tutur3u/platform';

export const headOfMain = () =>
  execFileSync(
    'git',
    ['ls-remote', `https://github.com/${REPOSITORY}.git`, 'refs/heads/main'],
    { encoding: 'utf8', timeout: 60000 }
  );

/** Stops a run before it builds, unless it was started for the newest commit on main with its receipt. */
export function checkStart({ expected, receipt, commit, main }) {
  if (!/^[0-9a-f]{40}$/u.test(expected ?? ''))
    throw new Error('Pass the full SHA of the commit');
  if (parseReceipt(receipt).commit !== expected)
    throw new Error('The receipt is for another commit');
  if (commit !== expected) throw new Error('The run has another commit');
  if (main !== `${expected}\trefs/heads/main\n`)
    throw new Error('The commit is not the head of main');
}

/** Starts the workflow with the receipt in this file. Without one, nothing starts. */
export async function requestRelease(file, main, run = execFileSync) {
  const receipt = parseReceipt(await readFile(file, 'utf8'));
  const { commit } = receipt;
  const text = JSON.stringify(receipt);
  checkStart({ expected: commit, receipt: text, commit, main });
  run(
    'gh',
    [
      'workflow',
      'run',
      'lumen-linux-release.yaml',
      '--ref',
      'main',
      '--repo',
      REPOSITORY,
      '-f',
      `expected_sha=${commit}`,
      '-f',
      `receipt=${text}`,
    ],
    { stdio: 'inherit' }
  );
}
