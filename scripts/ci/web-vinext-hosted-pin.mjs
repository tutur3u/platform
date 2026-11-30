import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const REMOTE = 'https://github.com/tutur3u/platform.git';
const REF = 'refs/heads/production';

/** Public Git transport keeps the Cloudflare and GitHub tokens out of this check. */
export function assertProductionGitRef(sha, exec = execFileSync) {
  assert.match(sha ?? '', /^[a-f0-9]{40}$/u);
  const result = exec('git', ['ls-remote', '--exit-code', REMOTE, REF], {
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
    `${sha}\t${REF}`,
    'Production ref changed before write'
  );
}
