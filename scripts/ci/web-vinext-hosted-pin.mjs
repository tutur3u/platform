import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const REMOTE = 'https://github.com/tutur3u/platform.git';

/** Public Git transport keeps the Cloudflare and GitHub tokens out of this check. */
export function assertProductionGitRef(
  sha,
  exec = execFileSync,
  branch = 'production'
) {
  assert.match(sha ?? '', /^[a-f0-9]{40}$/u);
  assert.ok(
    ['main', 'production'].includes(branch),
    'Unexpected release pin branch'
  );
  const ref = `refs/heads/${branch}`;
  const result = exec('git', ['ls-remote', '--exit-code', REMOTE, ref], {
    cwd: '/',
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 8000,
    env: {
      PATH: process.env.PATH,
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_TERMINAL_PROMPT: '0',
    },
  });
  assert.equal(
    result.trimEnd(),
    `${sha}\t${ref}`,
    'Production ref changed before write'
  );
}
