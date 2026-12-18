#!/usr/bin/env node
// Decides, without any store credential, whether the TestFlight review queue
// should dispatch a `retry_ios_review` run. It reads only GitHub Actions run
// and job metadata:
// - A build is waiting only when the newest completed release or review retry
//   whose iOS job succeeded ran its "Record deferred external TestFlight
//   review" step. That step runs only when verify-store.mjs reported that the
//   external review was deferred, so a queue with nothing deferred never
//   fetches the store bundle.
// - Three failed review retries in a row, with no successful release or retry
//   since, stop the queue and raise the internal alert. A successful release
//   or a successful retry (started by hand) clears the streak.
//   node review-queue-decision.mjs decide   (env: GITHUB_TOKEN, GITHUB_OUTPUT)
//   node review-queue-decision.mjs alert    (env: ALERT_STATE, ALERT_BODY, TTR_CI_ALERT_TOKEN)
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { reportTaskAlert, summarizeTaskAlert } from '../ci/ttr-task-alert.mjs';

const REPOSITORY = 'tutur3u/platform';
const STORE_WORKFLOW = 'mobile-deploy-stores.yaml';
export const ALERT_KEY = 'testflight-review-queue';
export const FAILURE_LIMIT = 3;
export const DEFERRED_STEP = 'Record deferred external TestFlight review';
export const IOS_JOBS = {
  release: 'Upload iOS to TestFlight',
  retry_ios_review: 'Retry latest eligible TestFlight review',
};
// A recovery is reported only for a retry that finished this recently, so a
// quiet queue does not post a recovery every hour.
export const RECOVERY_WINDOW_MS = 2 * 60 * 60 * 1000;
// Bounds the jobs reads one decision makes.
export const MAX_JOB_READS = 10;
const FAILED = new Set(['failure', 'timed_out']);

/**
 * Called by verify-store.mjs when a build's external review was deferred: the
 * step output lets the iOS job run its marker step, which this queue reads.
 */
export function recordExternalReviewDeferred(env = process.env) {
  if (env.GITHUB_OUTPUT)
    appendFileSync(env.GITHUB_OUTPUT, 'external_review=deferred\n');
}

/** The store mode of a run, from its dispatch title, or null. */
export function runMode(run) {
  if (run?.event !== 'workflow_dispatch') return null;
  const match = /^Mobile Store Deployment \(([a-z_]+)\)$/u.exec(
    run.display_title ?? ''
  );
  return match && Object.hasOwn(IOS_JOBS, match[1]) ? match[1] : null;
}

/** Completed release and review-retry runs, newest first. */
export function completedStoreRuns(runs) {
  return (runs ?? [])
    .filter((run) => run.status === 'completed' && runMode(run) !== null)
    .sort((a, b) => b.id - a.id);
}

/** Consecutive failed review retries since the last successful store run. */
export function failureStreak(runs) {
  let streak = 0;
  for (const run of completedStoreRuns(runs)) {
    if (run.conclusion === 'success') break;
    if (runMode(run) === 'retry_ios_review' && FAILED.has(run.conclusion))
      streak += 1;
  }
  return streak;
}

/**
 * Whether the iOS job of a run recorded a deferred external review: true or
 * false when its iOS job succeeded, null when that job did not succeed (the
 * run says nothing about the current state).
 */
export function deferredMarker(run, jobs) {
  const job = (jobs ?? []).find((item) => item.name === IOS_JOBS[runMode(run)]);
  if (job?.conclusion !== 'success') return null;
  const step = (job.steps ?? []).find((item) => item.name === DEFERRED_STEP);
  return step?.conclusion === 'success';
}

/**
 * Decides the queue's next action from run metadata. `readJobs(runId)` returns
 * the jobs of one run.
 */
export async function decideReviewRetry(runs, readJobs, now = Date.now()) {
  const streak = failureStreak(runs);
  if (streak >= FAILURE_LIMIT) {
    return {
      dispatch: false,
      alert: 'failing',
      reason: `${streak} review retries failed in a row; the queue is stopped until a store run succeeds`,
    };
  }
  let waiting = false;
  let source = null;
  let reads = 0;
  for (const run of completedStoreRuns(runs)) {
    if (reads >= MAX_JOB_READS) break;
    reads += 1;
    const marker = deferredMarker(run, await readJobs(run.id));
    if (marker === null) continue;
    waiting = marker;
    source = run;
    break;
  }
  const newestRetry = completedStoreRuns(runs).find(
    (run) => runMode(run) === 'retry_ios_review'
  );
  const recovered =
    streak === 0 &&
    newestRetry?.conclusion === 'success' &&
    now - Date.parse(newestRetry.updated_at ?? '') <= RECOVERY_WINDOW_MS;
  return {
    dispatch: waiting,
    alert: recovered ? 'recovered' : 'none',
    reason: waiting
      ? `run ${source.id} deferred external review`
      : source
        ? `run ${source.id} left no external review waiting`
        : 'no successful iOS store run recorded a deferred review',
  };
}

async function github(path, token) {
  const response = await fetch(`https://api.github.com${path}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    },
    redirect: 'error',
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok)
    throw new Error(
      `GitHub API ${path.split('?')[0]} failed (${response.status})`
    );
  return response.json();
}

export function alertBody(reason, runUrl) {
  return [
    'The TestFlight review queue stopped dispatching review retries.',
    '',
    `- Reason: ${reason}`,
    `- Queue run: ${runUrl}`,
    '',
    'Fix the failing retry, then start `Mobile Store Deployment` on main with `mode=retry_ios_review` or `mode=release`. A successful run clears the stop.',
  ].join('\n');
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const [mode] = process.argv.slice(2);
    const env = process.env;
    if (mode === 'decide') {
      const token = env.GITHUB_TOKEN;
      if (!token) throw new Error('GITHUB_TOKEN is required');
      const listing = await github(
        `/repos/${REPOSITORY}/actions/workflows/${STORE_WORKFLOW}/runs?event=workflow_dispatch&branch=main&status=completed&per_page=50`,
        token
      );
      const decision = await decideReviewRetry(
        listing.workflow_runs,
        async (runId) =>
          (
            await github(
              `/repos/${REPOSITORY}/actions/runs/${runId}/jobs?filter=latest&per_page=100`,
              token
            )
          ).jobs
      );
      console.log(
        `Review retry: ${decision.dispatch ? 'dispatch' : 'skip'} (${decision.reason}).`
      );
      if (env.GITHUB_OUTPUT) {
        appendFileSync(
          env.GITHUB_OUTPUT,
          `dispatch=${decision.dispatch}\nalert=${decision.alert}\nreason=${decision.reason.replace(/[\r\n]/gu, ' ')}\n`
        );
      }
    } else if (mode === 'alert') {
      const state = env.ALERT_STATE;
      if (state !== 'failing' && state !== 'recovered')
        throw new Error('ALERT_STATE must be failing or recovered');
      const runUrl = `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}`;
      const action = await reportTaskAlert({
        key: ALERT_KEY,
        state,
        title: 'TestFlight review queue stopped',
        body: alertBody(env.ALERT_REASON ?? state, runUrl),
        runUrl,
      });
      summarizeTaskAlert(ALERT_KEY, action, env);
      if (state === 'failing') {
        console.error(
          `::error title=TestFlight review queue stopped::${env.ALERT_REASON ?? ''}`
        );
        process.exitCode = 1;
      }
    } else {
      throw new Error('Expected decide or alert');
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
