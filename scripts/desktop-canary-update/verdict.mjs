// Usage: verdict.mjs job update|control|exchange | verdict.mjs run
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  GREEN,
  LOSS_SEEN,
  wordOfJob,
} from '../desktop-canary/signed-use/words.mjs';

const E = process.env;
const [mode, part] = process.argv.slice(2);
let isGood = false;
if (mode === 'job') {
  let written = '';
  try {
    written = readFileSync(join(E.RUNNER_TEMP, 'signed-use-word'), 'utf8');
  } catch {
    // The job stopped before it had a result.
  }
  const word = wordOfJob(part, written, [E.USED, E.NETWORK, E.SEALED, E.GONE]);
  appendFileSync(E.GITHUB_OUTPUT, `${part}=${word}\n`);
  console.log(`${part}: ${word}`);
  isGood = word === GREEN || word === LOSS_SEEN;
}
if (mode === 'run') {
  isGood =
    E.UPDATE === GREEN &&
    E.CONTROL === LOSS_SEEN &&
    E.EXCHANGE === GREEN &&
    E.JOBS === 'success' &&
    E.ATTEMPT === '1';
  const what = `build ${E.BEFORE_BUILD} (${E.BEFORE_COMMIT}) to ${E.AFTER_BUILD} (${E.AFTER_COMMIT})`;
  const text = `Update test ${what}: ${isGood ? 'GREEN' : 'NOT GREEN'} (update: ${E.UPDATE || 'none'}, control: ${E.CONTROL || 'none'}, exchange: ${E.EXCHANGE || 'none'})`;
  console.log(text);
  if (E.GITHUB_STEP_SUMMARY) appendFileSync(E.GITHUB_STEP_SUMMARY, `${text}\n`);
}
process.exitCode = isGood ? 0 : 1;
