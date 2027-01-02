// Which finished run signed both parts although a check failed after that, and
// which run then passed all checks of its files. The gate of the repetition and
// the one of publishing both decide with this. Nothing here asks GitHub itself.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { OLDER, RECHECK_LIMITS, RELEASE, WITHDRAWN } from './contract.mjs';
import { APP_TREE } from './release-source.mjs';

// SHA-256 of compact JSON [source_sha, signing, app tree]. The two sign jobs
// print tar and sealed sums before upload. Bind those outputs, the upload IDs
// and the app together, independently of the person requesting another run. It
// belongs to one finished signing run, so a repeat needs this value first.
const RECORD =
  '782d013225944d5abebd0fe48f83f9f3328fdd5aa1a48029662afc58f190a287';
export function assertRecord(source, signing, pin = RECORD) {
  assert.notEqual(
    String(signing?.run),
    WITHDRAWN.signing,
    'These files are withdrawn'
  );
  const bytes = JSON.stringify([source, signing, APP_TREE]);
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    pin,
    'Another signing record or app'
  );
}

export const SIGNING = '.github/workflows/desktop-stable-one-off.yaml';
export const RECHECK = '.github/workflows/desktop-stable-recheck.yaml';
/** How long the signed pair may qualify for a repeat. */
export const KEEP_MS = 48 * 60 * 60 * 1000;

const PARTS = ['release', 'successor'];
const SIGNED = PARTS.map((part) => `Sign and notarize (${part})`);
/** What has to be green before anybody may try the files again. */
const MADE = [
  'Admit this run',
  'Find the approval',
  ...PARTS.map((part) => `Build without credentials (${part})`),
  'Confirm the approval before the signing',
  ...SIGNED,
  'Confirm the approval before the checks',
];
export const RECEIPT = 'Write the receipt';
const FORGET = 'Delete the private files';
export const TRIALS = [
  ...[...Object.keys(OLDER), RELEASE.version].map(
    (from) => `From ${from} to the next version`
  ),
  ...['draft', 'answer', 'clean'].map((one) => `Idle update with ${one}`),
];

export const signingTitle = ({ version, build, claim, source }) =>
  ['stable-one-off', version, build, claim, source].join(' ');
/** It ends with the run whose files are tried, so a list of runs shows that. */
export const recheckTitle = ({
  version,
  build,
  claim,
  tools,
  approval,
  signing,
}) =>
  ['stable-recheck', version, build, claim, tools, approval, signing].join(' ');

/** By hand, on main, once, by the one account that may do this. */
function assertRun(run, { id, path, title, dispatch }) {
  for (const [found, expected] of [
    [String(run.id), id],
    [run.path, path],
    [run.display_title, title],
    [run.repository?.full_name, 'tutur3u/platform'],
    [run.head_repository?.full_name, 'tutur3u/platform'],
    [run.head_branch, 'main'],
    [run.head_sha, dispatch],
    [run.event, 'workflow_dispatch'],
    [run.actor?.login, 'vhpx'],
    [run.triggering_actor?.login, 'vhpx'],
    [run.run_attempt, 1],
    [run.status, 'completed'],
  ])
    assert.equal(found, expected, 'This is another run');
}
/** The finished run that signed this version, whether a check failed or not. */
export function assertSigner(run, { jobs }, id, source) {
  const claim = String(run.display_title).split(' ')[3];
  const title = signingTitle({ ...RELEASE, claim, source });
  assertRun(run, { id, path: SIGNING, title, dispatch: run.head_sha });
  assert.notEqual(id, WITHDRAWN.signing, 'These files are withdrawn');
  for (const name of SIGNED)
    assert.equal(
      jobs.find((job) => job.name === name)?.conclusion,
      'success',
      `${name} did not pass`
    );
  return claim;
}
/** The complete list of jobs, each with a name of its own. */
function jobsOf(run, { jobs, total_count: count }) {
  assert.ok(Array.isArray(jobs), 'The list of jobs is incomplete');
  assert.equal(jobs.length, count, 'The list of jobs is incomplete');
  for (const job of jobs) {
    assert.equal(job.run_id, run.id, 'A job is of another run');
    assert.equal(job.head_sha, run.head_sha, 'A job is of another commit');
    assert.equal(job.run_attempt, 1, 'A job was started again');
    assert.equal(job.status, 'completed', 'A job has not ended');
  }
  const found = new Map(jobs.map((job) => [job.name, job]));
  assert.equal(found.size, jobs.length, 'Two jobs have the same name');
  return found;
}

export function lostMac({ steps }) {
  return (
    Array.isArray(steps) &&
    steps.some(
      (one) =>
        one.name === 'The checks ended in time' && one.conclusion === 'success'
    ) &&
    steps.every((one) => ['success', 'skipped'].includes(one.conclusion))
  );
}

const redIn = (jobs) =>
  TRIALS.filter((name) => jobs.get(name)?.conclusion !== 'success').sort();

/**
 * Both parts were signed under a confirmed approval, and a check failed. Returns
 * the repeat deadline and which trials were red. Only a Mac that finished
 * every step can count as lost.
 */
export function assertSigned(run, list, { id, dispatch, ...request }) {
  const title = signingTitle(request);
  assertRun(run, { id, dispatch, path: SIGNING, title });
  assert.equal(run.conclusion, 'failure', 'This run did not fail');
  const jobs = jobsOf(run, list);
  assert.deepEqual(
    [...jobs.keys()].sort(),
    [...MADE, ...TRIALS, RECEIPT, FORGET].sort(),
    'The run has other jobs'
  );
  // The deletion as well, or an unsigned app could still be there.
  for (const name of [...MADE, FORGET])
    assert.equal(jobs.get(name).conclusion, 'success', `${name} did not pass`);
  for (const name of TRIALS)
    assert.ok(
      ['success', 'failure'].includes(jobs.get(name).conclusion) ||
        (jobs.get(name).conclusion === 'cancelled' && lostMac(jobs.get(name))),
      `${name} was stopped`
    );
  const { conclusion } = jobs.get(RECEIPT);
  assert.equal(conclusion, 'failure', 'This run has a receipt or was stopped');
  const times = SIGNED.map((name) => Date.parse(jobs.get(name).completed_at));
  assert.ok(!times.some(Number.isNaN), 'The time of the signing is missing');
  return {
    deadline: Math.max(...times) + KEEP_MS,
    failed: redIn(jobs),
    results: {
      admit: jobs.get(MADE[0]).conclusion,
      approve: jobs.get(MADE[1]).conclusion,
      build: jobs.get(MADE[2]).conclusion,
      confirm: jobs.get(MADE[4]).conclusion,
      sign: jobs.get(SIGNED[0]).conclusion,
      permit: jobs.get(MADE.at(-1)).conclusion,
    },
  };
}

/**
 * One run with every check green, so nobody adds up those of two runs. Its
 * receipt was there before the deadline.
 */
export function assertRechecked(
  run,
  list,
  { id, dispatch, deadline, ...request }
) {
  const title = recheckTitle(request);
  assertRun(run, { id, dispatch, path: RECHECK, title });
  assert.equal(run.conclusion, 'success', 'The repetition did not pass');
  const jobs = jobsOf(run, list);
  assert.deepEqual(
    [...jobs.keys()].sort(),
    [MADE[0], MADE[1], MADE.at(-1), ...TRIALS, RECEIPT].sort(),
    'The repetition has other jobs'
  );
  for (const [name, { conclusion }] of jobs)
    assert.equal(conclusion, 'success', `${name} did not pass`);
  for (const name of TRIALS)
    assert.ok(
      Date.parse(jobs.get(name).completed_at) <
        Math.min(deadline, Date.parse(RECHECK_LIMITS.try)),
      'A trial finished too late'
    );
  const end = Date.parse(jobs.get(RECEIPT).completed_at);
  assert.ok(
    end < Math.min(deadline, Date.parse(RECHECK_LIMITS.close)),
    'The receipt came too late'
  );
}

/** Each repetition with the files of this run, with what was red in it. */
export async function recheckRuns(signing, read) {
  const name = RECHECK.split('/').at(-1);
  const { workflow_runs: runs, total_count: count } = await read(
    `actions/workflows/${name}/runs?per_page=100`
  );
  assert.ok(Array.isArray(runs), 'The list of runs is incomplete');
  assert.equal(runs.length, count, 'The list of runs is incomplete');
  runs.sort((a, b) => a.run_number - b.run_number);
  assert.ok(
    runs.every((run, index) => run.run_number === index + 1),
    'A repetition is missing'
  );
  return runs.filter(
    (run) => String(run.display_title).split(' ').at(-1) === signing
  );
}
export async function earlierThan(own, signing, read) {
  const runs = await recheckRuns(signing, read);
  const index = runs.findIndex(({ id }) => String(id) === own);
  assert.ok(index >= 0, 'This run is not in the list');
  return runs.slice(0, index).map(({ id, status, conclusion, run_attempt }) => {
    assert.equal(status, 'completed', 'Another repetition is not finished');
    assert.equal(run_attempt, 1, 'A repetition was restarted');
    assert.ok(
      ['failure', 'cancelled'].includes(conclusion),
      'Another repetition did not fail'
    );
    return { run: String(id), conclusion };
  });
}

/** A matrix result alone cannot establish the membership of the matrix. */
export function assertTrials(run, head, { jobs, total_count }) {
  assert.ok(Array.isArray(jobs));
  assert.equal(jobs.length, total_count);
  const trials = jobs.filter(({ name }) => TRIALS.includes(name));
  assert.deepEqual(trials.map(({ name }) => name).sort(), [...TRIALS].sort());
  for (const job of trials) {
    assert.equal(String(job.run_id), run);
    assert.equal(job.head_sha, head);
    assert.equal(job.run_attempt, 1);
    assert.equal(job.status, 'completed');
    assert.equal(job.conclusion, 'success');
  }
}

/** The two locked files are this run's own. Returns when the first one ends. */
export function assertFiles({ artifacts, total_count: count }, run, files) {
  assert.ok(Array.isArray(artifacts), 'The list of files is incomplete');
  assert.equal(artifacts.length, count, 'The list of files is incomplete');
  assert.deepEqual(Object.keys(files ?? {}), PARTS, 'The files are missing');
  const ends = PARTS.map((part) => {
    const name = `stable-candidate-${part}-${run}`;
    const found = artifacts.filter((one) => one.name === name);
    assert.equal(found.length, 1, `${name} is not there once`);
    const [file] = found;
    assert.equal(String(file.id), files[part].id, `${name} is another file`);
    assert.equal(
      String(file.workflow_run?.id),
      run,
      `${name} is of another run`
    );
    assert.equal(file.expired, false, `${name} is gone`);
    return Date.parse(file.expires_at);
  });
  assert.ok(!ends.some(Number.isNaN), 'A file does not say when it ends');
  return Math.min(...ends);
}
