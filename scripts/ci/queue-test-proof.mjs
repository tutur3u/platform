// Test evidence of the merge queue for a commit on main.
//
// The queue runs the complete Test workflow on the exact commit that lands.
// Main can skip its repeat when this module proves the queue run. A release
// gate reads the queue run for such a commit, and also while main's own first
// run is unfinished. Without a complete proof, main runs every test.
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { runExecuted } from './release-relevant-ci.mjs';

const FILE = 'turbo-unit-tests.yaml';
const PATH = `.github/workflows/${FILE}`;
export const WORKFLOW_ID = 137637844;
const REPOSITORY = { id: 536896722, full_name: 'tutur3u/platform' };
const SHA = /^[a-f0-9]{40}$/u;
const QUEUE_BRANCH = /^gh-readonly-queue\/main\/pr-[1-9][0-9]*-[a-f0-9]{40}$/u;

// Main's Test run records a reused result with this job and step. The job also
// succeeds without a proof, so its own conclusion says nothing.
const REUSE_JOB = 'Reuse the Test result of the merge queue';
const REUSE_STEP = 'Record the proven queue run';
const COVERAGE = [0, 1, 2, 3].map((index) => `coverage-shard-${index}`);
const UNFINISHED = ['queued', 'in_progress', 'pending', 'requested', 'waiting'];

// Jobs whose named steps must have run in the queue. A skipped test, such as
// for a documentation-only change, is no proof.
const EXECUTED = {
  'Queue verdict: Test': ['Require the planned Test checks'],
  'Unit Tests (24)': [
    'Require root script tests',
    'Require every unit-test shard',
  ],
  'Root script tests (24)': ['Require all root script shards from one plan'],
  'Run tests and collect coverage': ['Require tests and coverage upload'],
  'Unit test shard (0)': ['Test'],
  'Unit test shard (1)': ['Test'],
  'Unit test shard (2)': ['Test'],
  'Unit test shard (3)': ['Test'],
};

const passed = (item) =>
  item?.status === 'completed' && item.conclusion === 'success';

function onlyPassed(items, name) {
  const matches = (items ?? []).filter((item) => item.name === name);
  return matches.length === 1 && passed(matches[0]) ? matches[0] : undefined;
}

const completeJobs = (payload, run) =>
  Array.isArray(payload?.jobs) &&
  payload.jobs.length === payload.total_count &&
  payload.jobs.every(
    (job) =>
      job.run_id === run.id &&
      job.run_attempt === 1 &&
      job.head_sha === run.head_sha
  );

const ours = (repository) =>
  repository?.id === REPOSITORY.id &&
  repository.full_name === REPOSITORY.full_name;

const fromQueue = (run, sha) =>
  Number.isSafeInteger(run?.id) &&
  run.id > 0 &&
  run.head_sha === sha &&
  run.event === 'merge_group' &&
  run.workflow_id === WORKFLOW_ID &&
  run.path === PATH &&
  QUEUE_BRANCH.test(run.head_branch ?? '') &&
  ours(run.repository) &&
  ours(run.head_repository) &&
  run.run_attempt === 1;

// Yields API paths below the repository and receives GitHub's answers, so that
// synchronous and asynchronous readers share one check. Returns the run with
// its jobs, `{ waiting: true }` for an unfinished run, or undefined.
function* queueRun(sha) {
  if (!SHA.test(sha ?? '')) return undefined;
  const listing =
    yield `actions/workflows/${FILE}/runs?event=merge_group&head_sha=${sha}&per_page=2`;
  if (listing?.total_count !== 1 || listing.workflow_runs?.length !== 1)
    return undefined;
  const [run] = listing.workflow_runs;
  if (!fromQueue(run, sha)) return undefined;
  if (UNFINISHED.includes(run.status)) return { waiting: true };
  if (!passed(run)) return undefined;

  const payload = yield `actions/runs/${run.id}/attempts/1/jobs?per_page=100`;
  if (!completeJobs(payload, run)) return undefined;
  for (const [name, steps] of Object.entries(EXECUTED)) {
    const job = onlyPassed(payload.jobs, name);
    if (!steps.every((step) => onlyPassed(job?.steps, step))) return undefined;
  }
  if (!runExecuted(FILE, payload)) return undefined;

  // A repeat that started during these reads makes the first result void.
  const latest = yield `actions/runs/${run.id}`;
  if (!fromQueue(latest, sha) || !passed(latest)) return undefined;
  return { run, payload };
}

// The queue run whose result main can reuse. Main also uploads its coverage.
function* reusableRun(sha) {
  const proof = yield* queueRun(sha);
  if (!proof?.run) return proof;
  const listing = yield `actions/runs/${proof.run.id}/artifacts?per_page=100`;
  const artifacts = listing?.artifacts;
  const complete =
    Array.isArray(artifacts) &&
    artifacts.length === listing.total_count &&
    COVERAGE.every((name) => {
      const matches = artifacts.filter((item) => item.name === name);
      return matches.length === 1 && matches[0].expired === false;
    });
  return complete ? proof : undefined;
}

function* evidence(run, payload) {
  const own = { run, payload };
  const main =
    run.path === PATH && run.event === 'push' && run.head_branch === 'main';
  if (!main || run.run_attempt !== 1) return own;
  const reused =
    passed(run) &&
    completeJobs(payload, run) &&
    onlyPassed(onlyPassed(payload.jobs, REUSE_JOB)?.steps, REUSE_STEP);
  const waiting =
    UNFINISHED.includes(run.status) &&
    completeJobs(payload, run) &&
    payload.jobs.every(
      (job) =>
        job.status !== 'completed' ||
        ['success', 'skipped'].includes(job.conclusion)
    );
  if (!reused && !waiting) return own;
  const proof = yield* queueRun(run.head_sha);
  return proof?.run ? proof : own;
}

// A green run is enough when the reuse job did not start. Otherwise the summary
// of the tests has to be green, in main's own run or in the proven queue run.
function* tests(run, payload) {
  const jobs = payload?.jobs;
  if (!passed(run) || !jobs?.length || jobs.length !== payload.total_count)
    return false;
  const started = jobs.some(
    (job) => job.name === REUSE_JOB && job.conclusion !== 'skipped'
  );
  if (!started) return true;
  const judged = yield* evidence(run, payload);
  return Boolean(onlyPassed(judged.payload.jobs, 'Unit Tests (24)'));
}

function answer(steps, read) {
  let step = steps.next();
  while (!step.done) step = steps.next(read(step.value));
  return step.value;
}

async function answerAsync(steps, read) {
  let step = steps.next();
  while (!step.done) step = steps.next(await read(step.value));
  return step.value;
}

/**
 * The merge queue run that executed and passed every test of `sha`, with its
 * jobs, or undefined. `read` takes an API path below the repository. A failed
 * read throws.
 */
export function queueTest(sha, read) {
  const proof = answer(queueRun(sha), read);
  return proof?.run ? proof : undefined;
}

/**
 * The run and jobs that a release gate judges for a main run. It is the queue
 * run when main's first Test attempt reused it, or is unfinished with no
 * failed job. The queue run is proven again here. Otherwise it is main's own
 * run, so a failed, cancelled, repeated or missing main run counts as before.
 */
export function testEvidence(run, payload, read) {
  return answer(evidence(run, payload), read);
}

/** `testEvidence` for a reader that returns a promise. */
export function testEvidenceAsync(run, payload, read) {
  return answerAsync(evidence(run, payload), read);
}

/**
 * Whether a green Test run on main may count by its conclusion. False when it
 * reused a queue result that is no longer proven, or repeated only some jobs.
 */
export function testsProven(run, payload, read) {
  return answer(tests(run, payload), read);
}

/** `testsProven` for a reader that returns a promise. */
export function testsProvenAsync(run, payload, read) {
  return answerAsync(tests(run, payload), read);
}

/**
 * Writes the id of the queue run that a main push can reuse, or nothing. The
 * push can come before the end of the queue run, which still uploads coverage
 * after its verdict, so an unfinished run is read again for some minutes.
 */
export async function main(
  env = process.env,
  {
    fetch: request = fetch,
    now = Date.now,
    pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    waitMs = 6 * 60_000,
    everyMs = 15_000,
  } = {}
) {
  const read = async (path) => {
    const response = await request(
      `https://api.github.com/repos/${REPOSITORY.full_name}/${path}`,
      {
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${env.GH_TOKEN}`,
          'X-GitHub-Api-Version': '2022-11-28',
        },
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
      }
    );
    if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
    return response.json();
  };
  let proof;
  let reason = 'The queue has no complete proof for this commit';
  try {
    const eligible =
      env.GITHUB_REPOSITORY === REPOSITORY.full_name &&
      env.GITHUB_EVENT_NAME === 'push' &&
      env.GITHUB_REF === 'refs/heads/main' &&
      env.GITHUB_RUN_ATTEMPT === '1';
    const deadline = now() + waitMs;
    while (eligible) {
      proof = await answerAsync(reusableRun(env.GITHUB_SHA), read);
      if (!proof?.waiting || now() + everyMs > deadline) break;
      await pause(everyMs);
    }
  } catch (error) {
    proof = undefined;
    reason = error.message;
  }
  const id = proof?.run?.id ?? '';
  console.log(
    id
      ? `The merge queue passed every test of this commit in run ${id}.`
      : `Every test runs on main. ${reason}.`
  );
  appendFileSync(env.GITHUB_OUTPUT, `run_id=${id}\n`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
