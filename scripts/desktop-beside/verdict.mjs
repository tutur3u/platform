// Usage: verdict.mjs job PART | verdict.mjs run
// Turns results into one fixed word per job, and those into one verdict.
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { judge, PARTS, wordOf } from './judge.mjs';

const E = process.env;

function ofJob(part) {
  let written = '';
  try {
    written = readFileSync(join(E.RUNNER_TEMP, 'signed-use-word'), 'utf8');
  } catch {
    // The job stopped before it had a result.
  }
  const outcomes = [E.USED, E.CLEARED, E.NETWORK, E.SEALED, E.GONE];
  const word = wordOf(part, written, outcomes);
  appendFileSync(E.GITHUB_OUTPUT, `${part}=${word}\n`);
  console.log(`${part}: ${word}`);
  return word === PARTS[part];
}

function ofRun() {
  const { isGreen, lines } = judge({
    words: JSON.parse(E.WORDS || '{}'),
    result: E.USE,
    attempt: E.ATTEMPT,
  });
  const text = [
    `Stable and Canary side by side: ${isGreen ? 'GREEN' : 'NOT GREEN'}`,
    ...lines.map(({ part, word }) => `- ${part}: ${word}`),
  ].join('\n');
  console.log(text);
  if (E.GITHUB_STEP_SUMMARY) appendFileSync(E.GITHUB_STEP_SUMMARY, `${text}\n`);
  return isGreen;
}

const [mode, part] = process.argv.slice(2);
let isGood = false;
try {
  if (mode === 'job') isGood = ofJob(part);
  if (mode === 'run') isGood = ofRun();
} catch {
  console.log('There is no result');
}
process.exitCode = isGood ? 0 : 1;
