// Run listing and readiness checks for the main release gate and branch watcher.
const SUCCESSFUL_CONCLUSIONS = new Set(['success', 'skipped', 'neutral']);

// One JSON object per page keeps ids as exact decimal strings and lets the
// caller prove the listing is complete instead of trusting a capped view.
const RUN_PAGE_JQ =
  '{total: .total_count, runs: [.workflow_runs[] | {databaseId: (.id | tostring), workflowDatabaseId: (.workflow_id | tostring), workflowName: .name, status, conclusion, event, headSha: .head_sha, createdAt: .created_at, updatedAt: .updated_at, url: .html_url}]} | tojson';

export function listCommitRuns(run, { branch, commit, repo }) {
  const query = new URLSearchParams({
    branch,
    head_sha: commit,
    per_page: '100',
  });
  const pages = String(
    run('gh', [
      'api',
      '--paginate',
      `repos/${repo}/actions/runs?${query}`,
      '--jq',
      RUN_PAGE_JQ,
    ])
  )
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  if (pages.length === 0) throw new Error('GitHub returned no run pages.');
  const runs = pages.flatMap((page) => page.runs);
  const ids = new Set(runs.map((entry) => entry.databaseId));
  // Runs registering mid-listing shift pages; a short, long or duplicated
  // listing is incomplete and never counts as settled.
  const complete =
    pages.every((page) => page.total === pages[0].total) &&
    Number.isSafeInteger(pages[0].total) &&
    runs.length === pages[0].total &&
    ids.size === runs.length &&
    runs.every((entry) => entry.headSha === commit);
  return { complete, runs };
}

export function getRuns(run, options) {
  const { complete, runs } = listCommitRuns(run, options);
  if (!complete) throw new Error('GitHub returned an incomplete run listing.');
  return runs;
}

export function runState(run) {
  return `${run.status}:${run.conclusion ?? ''}`;
}

export function summarizeRuns(runs = []) {
  const groups = new Map();
  for (const run of runs) {
    const state = runState(run);
    groups.set(state, (groups.get(state) ?? 0) + 1);
  }

  return [...groups.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([state, count]) => `${state}=${count}`)
    .join(', ');
}

export function failedRuns(runs = []) {
  return runs.filter((run) => {
    if (run.status !== 'completed') return false;
    return !SUCCESSFUL_CONCLUSIONS.has(run.conclusion);
  });
}

export function pendingRuns(runs = []) {
  return runs.filter((run) => run.status !== 'completed');
}

export function evaluateRunState(runs, { branch, commit }) {
  const failures = failedRuns(runs);
  const pending = pendingRuns(runs);
  const summary = [
    `branch=${branch}`,
    `sha=${commit.slice(0, 12)}`,
    `runs=${summarizeRuns(runs) || 'none'}`,
  ].join(' | ');

  return {
    failures,
    pending,
    ready: runs.length > 0 && failures.length === 0 && pending.length === 0,
    summary,
  };
}
