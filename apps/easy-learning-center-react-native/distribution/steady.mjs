// Repeats a read when GitHub did not answer properly. A clear refusal, such as
// a missing run or no access, ends at once. Uploads never go through here.
import { execFileSync } from 'node:child_process';
import { githubApi } from '../../../scripts/ci/independent-release-ci.mjs';

const TEMPORARY =
  /HTTP 5\d\d|error connecting|connection (?:reset|refused)|no such host|unexpected EOF|TLS handshake|i\/o timeout|deadline exceeded/iu;

const sleep = (ms) =>
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

export function temporary(error) {
  return (
    error?.code === 'ETIMEDOUT' ||
    error instanceof SyntaxError ||
    TEMPORARY.test(String(error?.stderr ?? ''))
  );
}

export function steady(read, { pause = sleep, tries = 4 } = {}) {
  for (let attempt = 1; ; attempt++) {
    try {
      return read();
    } catch (error) {
      if (attempt >= tries || !temporary(error)) throw error;
      pause(attempt * 5000);
    }
  }
}

// githubApi drops the error text, which names the reason.
const withReason = (file, args, options) =>
  execFileSync(file, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'] });

export const steadyApi = (args) => steady(() => githubApi(args, withReason));
