// Usage: verdict.mjs job PART | verdict.mjs run
// Turns results into one fixed word per job, and those into one verdict.
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { GREEN, isRound, judge, LOSS_SEEN, wordOfJob } from './words.mjs';

const E = process.env;

function ofJob(part) {
  let written = '';
  try {
    written = readFileSync(join(E.RUNNER_TEMP, 'signed-use-word'), 'utf8');
  } catch {
    // The job stopped before it had a result.
  }
  const word = wordOfJob(part, written, [E.USED, E.NETWORK, E.SEALED, E.GONE]);
  appendFileSync(E.GITHUB_OUTPUT, `${part}=${word}\n`);
  console.log(`${part}: ${word}`);
  return word === GREEN || word === LOSS_SEEN;
}

function ofRun() {
  const { isGreen, lines } = judge({
    round: E.ROUND,
    words: { ...JSON.parse(E.WORDS || '{}'), customer: E.CUSTOMER },
    results: E.ROUND === 'rest' ? [E.USE, E.CUSTOMER_JOB] : [E.USE],
    attempt: E.ATTEMPT,
  });
  const text = [
    `Round "${isRound(E.ROUND) ? E.ROUND : 'unknown'}": ${isGreen ? 'GREEN' : 'NOT GREEN'}`,
    ...lines.map(
      ({ part, word, why }) => `- ${part}: ${word}${why ? ` (${why})` : ''}`
    ),
    '- wiki: not tried. The app has no Wiki on this Mac, only Docs.',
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
