// Usage: verdict.mjs job PART | verdict.mjs run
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
    E.UNSENT === GREEN &&
    E.LIBRARY === GREEN &&
    E.CONTROL === LOSS_SEEN &&
    E.JOBS === 'success' &&
    E.ATTEMPT === '1';
  const text = `Ten steps, build ${E.BUILD} (${E.APP_COMMIT}): ${isGood ? 'GREEN' : 'NOT GREEN'} (1-3: ${E.UNSENT || 'none'}, 4-10: ${E.LIBRARY || 'none'}, control: ${E.CONTROL || 'none'})`;
  console.log(text);
  if (E.GITHUB_STEP_SUMMARY) appendFileSync(E.GITHUB_STEP_SUMMARY, `${text}\n`);
}
process.exitCode = isGood ? 0 : 1;
