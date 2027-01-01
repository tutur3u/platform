// Test evidence for a main commit while main's own Test run is unfinished.
//
// The merge queue runs the complete Test workflow on the exact commit that
// lands. Main then tests the same commit once more. A release gate does not
// need to wait for that repeat when the queue run proves every test.
import { runExecuted } from './release-relevant-ci.mjs';

const FILE = 'turbo-unit-tests.yaml';
const PATH = `.github/workflows/${FILE}`;
const WORKFLOW_ID = 137637844;
const REPOSITORY = { id: 536896722, full_name: 'tutur3u/platform' };
const SHA = /^[a-f0-9]{40}$/u;
const QUEUE_BRANCH = /^gh-readonly-queue\/main\/pr-[1-9][0-9]*-[a-f0-9]{40}$/u;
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
  'Unit test shard (4)': ['Test'],
  'Unit test shard (5)': ['Test'],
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

const queuePassed = (run, sha) =>
  Number.isSafeInteger(run?.id) &&
  run.id > 0 &&
  run.head_sha === sha &&
  run.event === 'merge_group' &&
  run.workflow_id === WORKFLOW_ID &&
  run.path === PATH &&
  QUEUE_BRANCH.test(run.head_branch ?? '') &&
  ours(run.repository) &&
  ours(run.head_repository) &&
  run.run_attempt === 1 &&
  passed(run);

/**
 * The merge queue run that executed and passed every test of `sha`, with its
 * jobs, or undefined. `read` takes an API path below the repository. A failed
 * read throws.
 */
export function queueTest(sha, read) {
  if (!SHA.test(sha ?? '')) return undefined;
  const listing = read(
    `actions/workflows/${FILE}/runs?event=merge_group&head_sha=${sha}&per_page=2`
  );
  if (listing?.total_count !== 1 || listing.workflow_runs?.length !== 1)
    return undefined;
  const [run] = listing.workflow_runs;
  if (!queuePassed(run, sha)) return undefined;

  const payload = read(`actions/runs/${run.id}/attempts/1/jobs?per_page=100`);
  if (!completeJobs(payload, run)) return undefined;
  for (const [name, steps] of Object.entries(EXECUTED)) {
    const job = onlyPassed(payload.jobs, name);
    if (!steps.every((step) => onlyPassed(job?.steps, step))) return undefined;
  }
  if (!runExecuted(FILE, payload)) return undefined;

  // A repeat that started during these reads makes the first result void.
  if (!queuePassed(read(`actions/runs/${run.id}`), sha)) return undefined;
  return { run, payload };
}

/**
 * The run and jobs that a release gate judges for a main run. It is the queue
 * run only while main's first Test attempt is unfinished with no failed job.
 * Otherwise it is main's own run, so a failed, cancelled, repeated or missing
 * main run counts as before.
 */
export function testEvidence(run, payload, read) {
  const own = { run, payload };
  const waiting =
    run.path === PATH &&
    run.event === 'push' &&
    run.head_branch === 'main' &&
    run.run_attempt === 1 &&
    UNFINISHED.includes(run.status) &&
    completeJobs(payload, run) &&
    payload.jobs.every(
      (job) =>
        job.status !== 'completed' ||
        ['success', 'skipped'].includes(job.conclusion)
    );
  return (waiting && queueTest(run.head_sha, read)) || own;
}
