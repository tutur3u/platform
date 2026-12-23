import { execFileSync } from 'node:child_process';

const REPO = 'tutur3u/platform';

/**
 * Every workflow that accepts a production release dispatch (`release` with
 * `source_sha`). The test compares this list with `.github/workflows`. It is
 * written out because the detector also runs from a staged copy of
 * `scripts/perf`, without the rest of the repository.
 */
export const PRODUCTION_WORKFLOWS = [
  'colab-cloudflare.yaml',
  'coordination-cloudflare.yaml',
  'cron-control-cloudflare.yaml',
  'deploy-coordinator-cloudflare.yaml',
  'devbox-control-cloudflare.yaml',
  'mastermind-cloudflare.yaml',
  'meet-cloudflare.yaml',
  'meet-realtime-cloudflare.yaml',
  'satellite-workers-production.yaml',
  'serving-workers-production.yaml',
  'tasks-cloudflare.yaml',
  'wave1-native-production.yaml',
  'web-opennext.yaml',
  'web-vinext-families-publish.yaml',
  'worlds-cloudflare.yaml',
];

/**
 * Decision (startedAt vs createdAt vs updatedAt):
 * - `updatedAt` moves whenever GitHub touches a run's metadata (retention
 *   expiry, log purge, annotations), so March runs 23586386392 and 23585501438
 *   updated in November would read as fresh production failures if filtered on
 *   `updatedAt`.
 * - `createdAt` never moves on metadata updates, but it also stays fixed on a
 *   rerun (`attempt > 1`), which would drop a rerun of an older run that fails
 *   inside the current detection window.
 * - `startedAt` (`run_started_at`) stays at March on metadata updates (both
 *   March runs have `startedAt` in 2026-03-26) AND advances to the rerun's
 *   execution time when an older run is re-run.
 * Therefore we filter by `startedAt ?? createdAt`, and fail closed (ignore)
 * when neither timestamp is parseable.
 *
 * Known fetch-horizon limit: `gh run list --limit 100` returns the 100 most
 * recently CREATED failed dispatches per workflow (GitHub orders by
 * `created_at` descending). A rerun of a run created earlier than the 100th
 * most recent failure will not be returned by this bounded query.
 */
export function deploymentFailureRecords(runs, { since, until }) {
  const from = Date.parse(since);
  const to = Date.parse(until);
  return runs
    .filter((run) => {
      const runTime = Date.parse(run.startedAt ?? run.createdAt);
      return (
        run.conclusion === 'failure' &&
        Number.isFinite(runTime) &&
        runTime >= from &&
        runTime <= to
      );
    })
    .map((run) => ({
      id: `perf-deploy-failure-${run.databaseId}`,
      type: 'production_deploy_failure',
      workflow: run.workflowName,
      sha: run.headSha,
      createdAt: run.createdAt ?? null,
      ...(run.startedAt ? { startedAt: run.startedAt } : {}),
      ...(Number.isInteger(run.attempt) ? { attempt: run.attempt } : {}),
      failedAt: run.updatedAt,
      runUrl: run.url,
    }));
}

/**
 * Production environments admit only `main` and `release/<app>/<sha12>` tags,
 * so a dispatch on any other ref cannot be a release; a rehearsal never
 * publishes. GitHub does not return a run's inputs, so a failed source-only
 * dispatch on `main` is still reported.
 */
function isReleaseRun({ displayTitle, event, headBranch }) {
  return (
    event === 'workflow_dispatch' &&
    (headBranch === 'main' || /^release\/[^/]+\/[^/]+$/u.test(headBranch)) &&
    !/\brehearsal\b/u.test(displayTitle)
  );
}

const cliGh = (args) =>
  JSON.parse(
    execFileSync('gh', args, {
      encoding: 'utf8',
      timeout: 30_000,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
  );

export function fetchProductionFailures(range, gh = cliGh) {
  const runs = PRODUCTION_WORKFLOWS.flatMap((workflow) =>
    gh([
      'run',
      'list',
      '--repo',
      REPO,
      '--workflow',
      workflow,
      '--event',
      'workflow_dispatch',
      '--status',
      'failure',
      '--limit',
      '100',
      '--json',
      'attempt,conclusion,createdAt,databaseId,displayTitle,event,headBranch,headSha,startedAt,updatedAt,url,workflowName',
    ])
  );
  return deploymentFailureRecords(runs.filter(isReleaseRun), range);
}
