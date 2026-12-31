import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { evaluateRunState, listCommitRuns } from './commit-run-listing.mjs';
import {
  testsProven,
  WORKFLOW_ID as TEST_WORKFLOW,
} from './queue-test-proof.mjs';

// Advisory workflows never gate promotion. They are matched by file path so a
// new or renamed workflow stays required until it is listed here.
export const ADVISORY_WORKFLOW_PATHS = new Set([
  '.github/workflows/e2e-fixture-smoke-report-only.yaml',
  '.github/workflows/e2e-framework-report-only.yaml',
  '.github/workflows/e2e-smoke-report-only.yaml',
  '.github/workflows/mail-e2e-report-only.yaml',
  '.github/workflows/main-queue-audit.yaml',
  '.github/workflows/mobile-e2e-framework-report-only.yaml',
  '.github/workflows/timer-starter.yaml',
]);

const WORKFLOW_ID = /^[1-9][0-9]*$/;

export function isWorkflowId(value) {
  return typeof value === 'string' && WORKFLOW_ID.test(value);
}

export function advisoryWorkflowIds(run, repository) {
  const rows = run('gh', [
    'api',
    '--paginate',
    `repos/${repository}/actions/workflows`,
    '--jq',
    '.workflows[] | [(.id | tostring), .path] | tojson',
  ]);
  // One JSON [id, path] row per line keeps ids and paths byte-exact. An id is
  // advisory only when it is a decimal string listed exactly once with an
  // allowlisted path; malformed, duplicated or conflicting rows stay required.
  const pathsById = new Map();
  for (const line of rows.split('\n').filter(Boolean)) {
    const row = JSON.parse(line);
    if (!Array.isArray(row) || !isWorkflowId(row[0])) continue;
    const path = row.length === 2 ? row[1] : null;
    pathsById.set(row[0], [...(pathsById.get(row[0]) ?? []), path]);
  }
  const ids = new Set();
  for (const [id, paths] of pathsById) {
    if (
      paths.length === 1 &&
      typeof paths[0] === 'string' &&
      ADVISORY_WORKFLOW_PATHS.has(paths[0])
    )
      ids.add(id);
  }
  return ids;
}

// A Test run on main can be green because it reused the merge queue's result.
function requireTests(run, repository, runs) {
  const read = (path) =>
    JSON.parse(run('gh', ['api', `repos/${repository}/${path}`]));
  for (const entry of runs) {
    if (
      entry.workflowDatabaseId !== String(TEST_WORKFLOW) ||
      entry.conclusion !== 'success'
    )
      continue;
    const test = read(`actions/runs/${entry.databaseId}`);
    const jobs = read(
      `actions/runs/${test.id}/attempts/${test.run_attempt}/jobs?per_page=100`
    );
    if (!testsProven(test, jobs, read))
      throw new Error(
        `No tests are proven for run ${test.id}; production was not promoted`
      );
  }
}

export async function waitReleaseMain({
  repository,
  currentRun,
  run = (command, args) =>
    execFileSync(command, args, { encoding: 'utf8', timeout: 30_000 }).trim(),
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now = Date.now,
  log = console.log,
  timeoutMs = 90 * 60_000,
}) {
  const commit = run('git', ['rev-parse', 'HEAD']);
  const options = { repo: repository, branch: 'main', commit };
  const deadline = now() + timeoutMs;
  let previousReadyIds = '';
  const advisoryIds = advisoryWorkflowIds(run, repository);
  while (now() < deadline) {
    const remote = run('git', ['ls-remote', 'origin', 'refs/heads/main']).split(
      /\s+/
    )[0];
    if (remote !== commit)
      throw new Error(
        'Main changed after release validation; production was not promoted'
      );
    // A retry/no-op can run on the same SHA it is checking. Waiting for this
    // orchestration run itself would deadlock. Allowlisted advisory workflows
    // are skipped; every other run, including one with a missing or malformed
    // workflow id, remains required.
    const listing = listCommitRuns(run, options);
    const runs = listing.runs.filter(
      (entry) =>
        String(entry.databaseId) !== String(currentRun) &&
        !(
          isWorkflowId(entry.workflowDatabaseId) &&
          advisoryIds.has(entry.workflowDatabaseId)
        )
    );
    const state = evaluateRunState(runs, options);
    log(`${state.summary}${listing.complete ? '' : ' | listing=incomplete'}`);
    if (state.failures.length)
      throw new Error('Main CI failed; production was not promoted');
    // An incomplete listing can hide a required run, so it never settles.
    const ids =
      listing.complete && state.ready
        ? runs
            .map((entry) => entry.databaseId)
            .sort()
            .join(',')
        : '';
    // Require a second settled observation so late push workflows can register.
    if (ids && ids === previousReadyIds) {
      requireTests(run, repository, runs);
      return commit;
    }
    previousReadyIds = ids;
    await sleep(30_000);
  }
  throw new Error('Timed out waiting for main CI; production was not promoted');
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  await waitReleaseMain({
    repository: process.env.GITHUB_REPOSITORY,
    currentRun: process.env.GITHUB_RUN_ID,
  });
}
