#!/usr/bin/env node
// Starts a mobile store release when a release gate finishes green on the main
// tip and the tip is due: its apps/mobile tree differs from the last uploaded
// one and the publisher's own admission (`requireAppReleaseCi`) accepts it.
// Every answer comes from what GitHub shows now; the trigger records nothing.
//
// A commit gets one release run: an open run is left to decide, and a run that
// was admitted and then failed waits for a person. The store workflow also runs
// one at a time and decides again whether the tree is already uploaded, the
// version ledger gives a commit one build number, and each store job refuses a
// build its store already has. mobile-store-beta has no required reviewer:
// the release runs once its own admission passes.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { freshReleaseRead } from '../ci/pinned-source.mjs';
import { requireAppReleaseCi } from '../ci/independent-release-ci.mjs';
import {
  decideStorePublish,
  githubRequest,
  loadRecordedTree,
  treeAt,
} from './store-publish-gate.mjs';

const REPOSITORY = 'tutur3u/platform';
const SHA = /^[0-9a-f]{40}$/u;
const WORKFLOW = 'mobile-deploy-stores.yaml';

export const RELEASE_TITLE = 'Mobile Store Deployment (release)';
export const ADMISSION_JOB = 'Admit main dispatch and Mobile release CI';

// The dispatch ref selects trusted tooling. The input selects the checked build.
export function dispatchArgs(sha) {
  assert.match(sha ?? '', SHA);
  return [...DISPATCH_ARGS, '-f', `inputs[source_sha]=${sha}`];
}

const PIN_TITLE = /^Mobile Store Deployment ([a-f0-9]{40}) \(release\)$/u;
const DISPATCH_ARGS = Object.freeze([
  'api',
  '-X',
  'POST',
  `repos/${REPOSITORY}/actions/workflows/${WORKFLOW}/dispatches`,
  '-f',
  'ref=main',
  '-f',
  'inputs[mode]=release',
]);

function ordinaryRuns(gh, filter = '') {
  const runs = new Map();
  let total;
  for (let page = 1; page <= 10; page++) {
    const result = gh([
      'api',
      `repos/${REPOSITORY}/actions/workflows/${WORKFLOW}/runs?${filter}event=workflow_dispatch&branch=main&per_page=100&page=${page}`,
    ]);
    total ??= result.total_count;
    assert.ok(
      Number.isSafeInteger(total) && total >= 0 && total <= 1000,
      'Incomplete dispatch history'
    );
    assert.equal(result.total_count, total, 'Dispatch history moved');
    assert.ok(Array.isArray(result.workflow_runs));
    assert.equal(
      result.workflow_runs.length,
      Math.min(100, total - runs.size),
      'Incomplete dispatch history'
    );
    for (const run of result.workflow_runs) {
      assert.ok(
        Number.isSafeInteger(run.id) && run.id > 0 && !runs.has(run.id),
        'Ambiguous dispatch history'
      );
      runs.set(run.id, run);
    }
    if (runs.size === total) break;
  }
  assert.equal(runs.size, total);
  return [...runs.values()].filter(
    (run) =>
      run.event === 'workflow_dispatch' &&
      (run.display_title === RELEASE_TITLE || PIN_TITLE.test(run.display_title))
  );
}

/** Match the pinned source even when the dispatch ran on a newer main. */
export function releaseRuns(sha, gh) {
  assert.match(sha ?? '', SHA, 'Release lookup needs a full SHA');
  return ordinaryRuns(gh).filter(
    (run) => (PIN_TITLE.exec(run.display_title)?.[1] ?? run.head_sha) === sha
  );
}

// In the order a run moves through them.
const OPEN_STATUSES = [
  'requested',
  'queued',
  'pending',
  'in_progress',
  'waiting',
];

/**
 * Whether any commit's ordinary release is open and may still upload. A rerun
 * keeps its old place in the listing, so each open status is also read alone.
 */
export function releasePending(gh) {
  return ['', ...OPEN_STATUSES.map((status) => `status=${status}&`)].some(
    (filter) =>
      ordinaryRuns(gh, filter).some((run) => run.status !== 'completed')
  );
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// A run that ended before any job was created has no admission to read.
const NO_JOBS = new Set(['cancelled', 'startup_failure']);

/**
 * Why an earlier release run leaves nothing to start for the commit, or null.
 *
 * An open run decides for the commit itself. One that was admitted and then
 * did not succeed waits for a person. A refused run started nothing and is
 * ignored. A running release that shows no outcome of its admission may have
 * read the gates before the one that just finished, so that outcome is awaited:
 * the commit needs a new release if it was refused, and none if it was admitted.
 */
export async function earlierRelease(
  sha,
  gh,
  { attempts = 36, sleep = pause } = {}
) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    let settling = false;
    for (const run of releaseRuns(sha, gh)) {
      if (run.status === 'completed' && run.conclusion === 'success') continue;
      const admission = gh([
        'api',
        `repos/${REPOSITORY}/actions/runs/${run.id}/jobs?filter=latest&per_page=100`,
      ]).jobs.find((job) => job.name === ADMISSION_JOB);
      const admitted = admission?.conclusion === 'success';
      if (run.status === 'completed') {
        if (admitted) return 'release-failed';
        if (!admission && !NO_JOBS.has(run.conclusion))
          throw new Error('An earlier release has no readable admission');
      } else if (admitted) return 'release-open';
      else if (
        admission?.status === 'in_progress' ||
        (run.status === 'in_progress' && admission?.status !== 'completed')
      )
        settling = true;
      else if (admission?.status !== 'completed') return 'release-open';
    }
    if (!settling) return null;
    await sleep(10_000);
  }
  throw new Error('An earlier release admission did not settle');
}

const REFUSED = 'not-admitted: ';

/**
 * Whether the completion at `eventSha` should start a release. Only a refusal
 * by the release gates is a skip; an unreadable answer throws, so the trigger
 * run fails visibly instead of dropping the release.
 */
export async function planStoreRelease({
  eventSha,
  mainHead,
  earlierRelease: earlier,
  releasePending: pending,
  publishDecision,
  admit,
}) {
  assert.match(eventSha ?? '', SHA, 'Trigger needs a full event SHA');
  const plan = (dispatch, reason) => ({ dispatch, reason, sha: eventSha });
  if (mainHead() !== eventSha) return plan(false, 'not-tip');
  const covered = await earlier(eventSha);
  if (covered) return plan(false, covered);
  // An open release of another commit can still replace the uploaded tree, so
  // "unchanged" is not final: the new run queues behind it and decides then.
  // This is read before the upload history, so a release that finishes in
  // between is seen by one of the two reads.
  const undecided = pending();
  const decision = await publishDecision(eventSha);
  if (!decision.publish && !undecided) return plan(false, decision.reason);
  try {
    admit(eventSha);
  } catch (error) {
    if (error?.code !== 'ERR_ASSERTION') throw error;
    return plan(false, `${REFUSED}${error.message}`);
  }
  return plan(true, decision.publish ? decision.reason : 'behind-open-release');
}

// Skips that rest on evidence GitHub can list late: gates that look unfinished,
// and an upload history that does not show the newest upload yet.
const rereads = ({ reason }) =>
  reason === 'unchanged' || reason.startsWith(REFUSED);

/**
 * Plans, and plans once more a minute after a skip that late evidence can
 * cause, because no later completion may come. Sends at most one dispatch, then holds the commit's one slot until
 * the run is listed, so the next completion sees it. An unlisted dispatch
 * fails the trigger even if main advances before the run appears.
 */
export async function runStoreReleaseTrigger({
  execute,
  gh,
  attempts = 36,
  sleep = pause,
  ...options
}) {
  let plan = await planStoreRelease(options);
  if (rereads(plan)) {
    await sleep(60_000);
    plan = await planStoreRelease(options);
  }
  if (!plan.dispatch) return plan;
  const known = new Set(releaseRuns(plan.sha, gh).map((run) => run.id));
  execute(dispatchArgs(plan.sha));
  for (let attempt = 0; attempt < attempts; attempt++) {
    const started = releaseRuns(plan.sha, gh).find((run) => !known.has(run.id));
    // GitHub cancels a run that arrives at a full queue.
    if (started?.conclusion === 'cancelled')
      throw new Error('The dispatched release run was cancelled');
    if (started) return { ...plan, runId: started.id };
    await sleep(5_000);
  }
  throw new Error('The dispatched release run is not listed');
}

// Leaves the job's own timeout room for checkout and setup.
const TIME_LIMIT = 15 * 60_000;

/**
 * Runs `work` under one limit for all its waiting and retrying. Past it the
 * result is an error, never a quiet end. Waits on GitHub that block this
 * thread keep the timer from firing, so `work` also calls the given check
 * before each request.
 */
export async function withTimeLimit(
  work,
  { limit = TIME_LIMIT, now = Date.now } = {}
) {
  const end = now() + limit;
  const late = () => new Error('No release decision within the time limit');
  let timer;
  const expiry = new Promise((_, reject) => {
    timer = setTimeout(() => reject(late()), limit);
  });
  const check = () => {
    if (now() >= end) throw late();
  };
  try {
    const result = await Promise.race([work(check), expiry]);
    check();
    return result;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Repeats a failed read, so one failed request does not lose the last gate
 * completion of a commit. Dispatches are never repeated.
 */
export function retryRead(
  read,
  {
    attempts = 4,
    check = () => {},
    wait = (ms) =>
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms),
  } = {}
) {
  return (...args) => {
    for (let attempt = 1; ; attempt++) {
      check();
      try {
        return read(...args);
      } catch (error) {
        if (attempt >= attempts) throw error;
        wait(2_000 * 2 ** (attempt - 1));
      }
    }
  };
}

/** `retryRead` for a read that returns a promise. */
export function retryAsyncRead(
  read,
  {
    attempts = 4,
    check = () => {},
    wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  } = {}
) {
  return async (...args) => {
    for (let attempt = 1; ; attempt++) {
      check();
      try {
        return await read(...args);
      } catch (error) {
        if (attempt >= attempts) throw error;
        await wait(2_000 * 2 ** (attempt - 1));
      }
    }
  };
}

const text = (value) => typeof value === 'string' && value !== '';
const positive = (value) => Number.isSafeInteger(value) && value > 0;
const CONCLUSIONS = new Set([
  'action_required',
  'cancelled',
  'failure',
  'neutral',
  'skipped',
  'stale',
  'startup_failure',
  'success',
  'timed_out',
]);
const settled = (entry) =>
  entry?.status === 'completed'
    ? CONCLUSIONS.has(entry.conclusion)
    : OPEN_STATUSES.includes(entry?.status);

// Every field that release admission, the upload history and this file read.
// A commit's run has a branch; a listing can hold others, such as runs of a
// deleted fork, whose repository or branch is null.
const READABLE = {
  workflow_runs: (run) =>
    settled(run) &&
    ['id', 'run_number', 'run_attempt'].every((field) =>
      positive(run[field])
    ) &&
    text(run.head_sha) &&
    SHA.test(run.head_sha) &&
    text(run.event) &&
    text(run.display_title) &&
    text(run.repository?.full_name) &&
    (!['push', 'workflow_dispatch'].includes(run.event) ||
      (text(run.head_branch) && text(run.head_repository?.full_name))),
  jobs: (job) =>
    settled(job) &&
    text(job.name) &&
    (job.conclusion !== 'success' ||
      (Array.isArray(job.steps) && job.steps.length > 0)) &&
    (job.steps ?? []).every((step) => settled(step) && text(step.name)),
  artifacts: (artifact) =>
    positive(artifact?.id) &&
    text(artifact.name) &&
    typeof artifact.expired === 'boolean',
};

// The entries this page of a listing holds, by the listing's own total.
function pageSize(route, total) {
  const query = new URLSearchParams(route.split('?')[1]);
  const size = Number(query.get('per_page') ?? 30);
  const before = size * (Number(query.get('page') ?? 1) - 1);
  return Math.min(size, Math.max(0, total - before));
}

/**
 * Returns a GitHub answer that has what the trigger reads. A listing without
 * its list, shorter than its own total, or with an entry missing a field,
 * throws a plain error, so it is retried and never taken for a refusal by the
 * gates.
 */
export function readable(route, data) {
  const listing = /\/(runs|jobs|artifacts)\?/u.exec(route)?.[1];
  const list = listing === 'runs' ? 'workflow_runs' : listing;
  if (
    list &&
    !(
      Array.isArray(data?.[list]) &&
      data[list].every(READABLE[list]) &&
      Number.isSafeInteger(data.total_count) &&
      data[list].length >= pageSize(route, data.total_count)
    )
  )
    throw new Error(`GitHub answered without readable ${list}`);
  if (
    route.endsWith('/git/ref/heads/main') &&
    !(
      data?.ref === 'refs/heads/main' &&
      text(data.object?.sha) &&
      SHA.test(data.object.sha)
    )
  )
    throw new Error('Cannot read refs/heads/main');
  return data;
}

/**
 * Returns an answer unless it is a listing of the gate that woke this run and
 * does not show that gate's success yet. A listing can lag behind the event;
 * read as a refusal, it would drop the commit's last wake.
 */
export function withFinishedGate(route, data, gate) {
  const file = gate.path.split('/').at(-1);
  if (!route.includes(`/workflows/${file}/runs?head_sha=${gate.head_sha}&`))
    return data;
  const run = data.workflow_runs.find(({ id }) => id === gate.id);
  if (
    !run ||
    run.run_attempt < gate.run_attempt ||
    (run.run_attempt === gate.run_attempt && run.conclusion !== 'success')
  )
    throw new Error(`GitHub does not list the finished ${file} run yet`);
  return data;
}

/**
 * Returns a check that rejects the jobs of a finished run while one of them
 * still shows as unfinished, or while a successful run shows none: the jobs can
 * lag behind the run.
 */
export function finishedJobs() {
  const finished = new Map();
  return (route, data) => {
    for (const run of data?.workflow_runs ?? [])
      finished.set(
        String(run.id),
        run.status === 'completed' && run.conclusion
      );
    const id = /\/actions\/runs\/(\d+)\/.*jobs\?/u.exec(route)?.[1];
    if (finished.get(id) && data.jobs.some((job) => job.status !== 'completed'))
      throw new Error('GitHub shows unfinished jobs in a finished run');
    if (finished.get(id) === 'success' && data.total_count === 0)
      throw new Error('GitHub shows no jobs in a successful run');
    return data;
  };
}

const runGh = (args) =>
  execFileSync('gh', args, {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    timeout: 20_000,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

async function main(check) {
  const token = process.env.GH_TOKEN;
  assert.ok(token, 'GH_TOKEN is required');
  const { workflow_run: gate } = JSON.parse(
    readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')
  );
  const jobsFinished = finishedJobs();
  const gh = retryRead(
    (args) => {
      const route = args.at(-1);
      const data = readable(route, freshReleaseRead(args));
      return withFinishedGate(route, jobsFinished(route, data), gate);
    },
    { check }
  );
  const plan = await runStoreReleaseTrigger({
    eventSha: process.env.HEAD_SHA,
    gh,
    execute: (args) => {
      check();
      runGh(args);
    },
    mainHead: () => {
      const ref = gh(['api', `repos/${REPOSITORY}/git/ref/heads/main`]);
      return ref.object.sha;
    },
    earlierRelease: (sha) => earlierRelease(sha, gh),
    releasePending: () => releasePending(gh),
    publishDecision: async (sha) =>
      decideStorePublish({
        currentTree: treeAt(sha),
        recordedTree: await loadRecordedTree({
          repo: REPOSITORY,
          token,
          readTree: treeAt,
          request: retryAsyncRead(
            async (route, ...rest) =>
              jobsFinished(
                route,
                readable(route, await githubRequest(route, ...rest))
              ),
            { check }
          ),
          macEnabled: process.env.MAC_APP_STORE_ENABLED === 'true',
        }),
        force: false,
      }),
    admit: (sha) =>
      requireAppReleaseCi({ appDir: 'apps/mobile', source: sha, gh }),
  });
  const outcome = plan.dispatch
    ? `dispatched${plan.runId ? ` as run ${plan.runId}` : ''}`
    : 'skipped';
  const line = `Mobile store release ${outcome} (${plan.reason}) at ${plan.sha}`;
  console.log(line);
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  withTimeLimit(main).catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    // A request may still be open after the time limit.
    process.exit(1);
  });
}
