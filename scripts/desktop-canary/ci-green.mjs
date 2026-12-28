import assert from 'node:assert/strict';

const repo = 'tutur3u/platform';
const sha = /^[a-f0-9]{40}$/;
export const checks = new Map([
  ['main-fast-checks.yaml', ['Main Fast Checks']],
  [
    'turbo-unit-tests.yaml',
    ['Unit Tests (24)', 'Run tests and collect coverage'],
  ],
  ['type-check.yaml', ['Type Check']],
  ['security-checks.yaml', ['Secret scan']],
  ['oxc-check.yaml', ['Oxfmt Format Check', 'Oxlint Lint Check']],
]);

const ok = (result) =>
  result.status === 'completed' && result.conclusion === 'success';

async function history(read, file, source) {
  const query =
    'branch=main&event=push&per_page=100' +
    (source ? '&head_sha=' + source : '');
  const { workflow_runs: runs, total_count: total } = await read(
    'actions/workflows/' + file + '/runs?' + query
  );
  assert.equal(runs.length, Math.min(total, 100));
  const latest = new Map();
  for (const run of runs) {
    assert.equal(run.path, '.github/workflows/' + file);
    assert.equal(run.event, 'push');
    assert.equal(run.head_branch, 'main');
    assert.equal(run.repository.full_name, repo);
    assert.equal(run.head_repository.full_name, repo);
    assert.match(run.head_sha, sha);
    assert.ok(Number.isSafeInteger(run.id) && run.id > 0);
    if (!latest.has(run.head_sha) || latest.get(run.head_sha).id < run.id)
      latest.set(run.head_sha, run);
  }
  return latest;
}

async function passed(read, run, required) {
  if (!run || !ok(run)) return false;
  assert.ok(Number.isSafeInteger(run.run_attempt) && run.run_attempt > 0);
  const { jobs, total_count: total } = await read(
    'actions/runs/' +
      run.id +
      '/attempts/' +
      run.run_attempt +
      '/jobs?per_page=100'
  );
  assert.equal(jobs.length, total);
  return required.every(
    (name) =>
      jobs.filter(
        (job) =>
          job.name === name &&
          job.head_sha === run.head_sha &&
          job.run_id === run.id &&
          job.run_attempt === run.run_attempt &&
          ok(job)
      ).length === 1
  );
}

// Only walk first parents of the protected event commit. A run on a merged
// branch, or an older success followed by a failing rerun, cannot qualify.
export async function greenSource(read, tip, exact = false) {
  assert.match(tip, sha);
  const histories = await Promise.all(
    [...checks.keys()].map((file) => history(read, file, exact ? tip : null))
  );
  const parents = new Map();
  if (!exact) {
    const commits = await read('commits?sha=' + tip + '&per_page=100');
    assert.equal(commits[0].sha, tip);
    for (const commit of commits)
      parents.set(commit.sha, commit.parents[0]?.sha);
  }
  let source = tip;
  for (let index = 0; source && index < 100; index++) {
    assert.match(source, sha);
    const runs = histories.map((list) => list.get(source));
    if (runs.every((run) => run && ok(run))) {
      const results = await Promise.all(
        [...checks.values()].map((names, i) => passed(read, runs[i], names))
      );
      if (results.every(Boolean)) return source;
    }
    source = parents.get(source);
  }
  throw new Error('No verified main source in the available history');
}
