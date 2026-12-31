import assert from 'node:assert/strict';
import { testEvidenceAsync } from '../ci/queue-test-proof.mjs';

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

export const execution = new Map([
  ['Main Fast Checks', ['Require successful selected checks']],
  [
    'Unit Tests (24)',
    ['Require every unit-test shard', 'Require root script tests'],
  ],
  ['Run tests and collect coverage', ['Require tests and coverage upload']],
  ['Type Check', ['Run type check']],
  ['Secret scan', ['Scan for secrets']],
  ['Oxfmt Format Check', ['Check Oxc formatting']],
  ['Oxlint Lint Check', ['Check Oxc linting']],
]);

export async function sameReleaseInputs(read, source, tip) {
  assert.match(source, sha);
  assert.match(tip, sha);
  if (source === tip) return;
  const result = await read('compare/' + source + '...' + tip);
  assert.equal(result.status, 'ahead');
  assert.equal(result.behind_by, 0);
  assert.equal(result.merge_base_commit?.sha, source);
  assert.ok(
    Array.isArray(result.files) &&
      result.files.length > 0 &&
      result.files.length < 300
  );
  for (const entry of result.files) {
    assert.equal(typeof entry.filename, 'string');
    if (entry.status === 'renamed')
      assert.equal(typeof entry.previous_filename, 'string');
    for (const name of [entry.filename, entry.previous_filename].filter(
      Boolean
    ))
      assert.doesNotMatch(
        name,
        /^(?:\.github\/|scripts\/(?:desktop-|safe-fs\.)|apps\/desktop\/app\/src\/main\/private-update\/)/
      );
  }
}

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

async function passed(read, mainRun, required) {
  if (!mainRun || !ok(mainRun)) return false;
  assert.ok(
    Number.isSafeInteger(mainRun.run_attempt) && mainRun.run_attempt > 0
  );
  const own = await read(
    'actions/runs/' +
      mainRun.id +
      '/attempts/' +
      mainRun.run_attempt +
      '/jobs?per_page=100'
  );
  const { run, payload } = await testEvidenceAsync(mainRun, own, read);
  const { jobs, total_count: total } = payload;
  assert.equal(jobs.length, total);
  return required.every(
    (name) =>
      jobs.filter(
        (job) =>
          job.name === name &&
          job.head_sha === run.head_sha &&
          job.run_id === run.id &&
          job.run_attempt === run.run_attempt &&
          ok(job) &&
          execution.get(name)?.every((requiredStep) => {
            const matches = job.steps?.filter(
              (step) => step.name === requiredStep
            );
            return matches?.length === 1 && ok(matches[0]);
          })
      ).length === 1
  );
}

// Only walk first parents of the protected event commit. A run on a merged
// branch, or an older success followed by a failing rerun, cannot qualify.
export async function greenSource(
  read,
  tip,
  exact = false,
  allowPending = false
) {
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
  // A pending tip must not hide a verified first parent. Defer only when
  // the search found no eligible source and the tip has valid pending work.
  if (allowPending) {
    let pending = false;
    for (const [index, names] of [...checks.values()].entries()) {
      const run = histories[index].get(tip);
      if (
        run &&
        ['queued', 'in_progress', 'waiting', 'pending', 'requested'].includes(
          run.status
        ) &&
        run.conclusion === null &&
        Number.isSafeInteger(run.run_attempt) &&
        run.run_attempt > 0
      ) {
        pending = true;
      } else if (!(await passed(read, run, names))) {
        throw new Error('Missing or failed pinned Canary checks');
      }
    }
    if (pending) return null;
  }
  throw new Error('No verified main source in the available history');
}
