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

// The release workflow and the checks that qualify a source, with every path
// under .github that they name. The scripts of those checks are not listed: the
// source has already passed with its own copy. ci-green.test.mjs reads the
// workflows and fails for a path that is missing here.
export const workflowInputs = new Map([
  ['.github/actions/pr-runner-hygiene', 'tree'],
  ['.github/actions/run-with-turbo-remote-cache', 'tree'],
  ['.github/actions/setup-bun-with-retry', 'tree'],
  ['.github/actions/setup-turbo-fallback-cache', 'tree'],
  ['.github/security', 'tree'],
  ['.github/workflows/check-migration-timestamps.yml', 'blob'],
  ['.github/workflows/ci-check.yml', 'blob'],
  ['.github/workflows/ci-plan.yaml', 'blob'],
  ['.github/workflows/codecov.yaml', 'blob'],
  ['.github/workflows/codex-plugin.yaml', 'blob'],
  ['.github/workflows/desktop-nightly-release.yaml', 'blob'],
  ['.github/workflows/docs-seo-check.yaml', 'blob'],
  ['.github/workflows/i18n-validation.yaml', 'blob'],
  ['.github/workflows/main-fast-checks.yaml', 'blob'],
  ['.github/workflows/mobile-api-mappings.yaml', 'blob'],
  ['.github/workflows/oxc-check.yaml', 'blob'],
  ['.github/workflows/security-checks.yaml', 'blob'],
  ['.github/workflows/turbo-unit-tests.yaml', 'blob'],
  ['.github/workflows/type-check.yaml', 'blob'],
]);

// The scripts that build, sign and deliver a Canary. Scripts of other systems
// and channels are not used here. The same test checks their imports and the
// scripts that the release workflow names.
export const scriptInputs = new Map([
  ['scripts/desktop-canary', 'tree'],
  ['scripts/desktop-deployment', 'tree'],
  ['scripts/desktop-nightly', 'tree'],
  ['scripts/lumen-packs/desktop.mjs', 'blob'],
  ['scripts/lumen-packs/downloads.mjs', 'blob'],
  ['scripts/mobile-deployment/build-name.mjs', 'blob'],
  ['scripts/ci/security-register-gate.mjs', 'blob'],
  ['scripts/ci/normalize-release-notes.js', 'blob'],
  ['scripts/ci/release-note-policy.js', 'blob'],
  ['scripts/safe-fs.js', 'blob'],
  ['packages/utils/src/release-note-policy-core.cjs', 'blob'],
  ['packages/utils/src/release-note-policy.json', 'blob'],
]);

const kinds = new Map([
  ['040000', 'tree'],
  ['100644', 'blob'],
  ['100755', 'blob'],
]);

// `trees` is shared by both commits, so equal folders are read once.
async function releaseInputs(read, commit, trees) {
  const entriesOf = (id) => {
    if (!trees.has(id))
      trees.set(
        id,
        read('git/trees/' + id).then(({ tree, truncated }) => {
          assert.equal(truncated, false, 'Incomplete release inputs');
          assert.ok(Array.isArray(tree), 'Incomplete release inputs');
          return tree;
        })
      );
    return trees.get(id);
  };
  async function identity(path, expectedType) {
    let entry = { type: 'tree', sha: commit };
    for (const name of path.split('/')) {
      assert.equal(entry.type, 'tree', 'Missing release input: ' + path);
      const found = (await entriesOf(entry.sha)).filter(
        (item) => item.path === name
      );
      assert.equal(found.length, 1, 'Missing release input: ' + path);
      [entry] = found;
      assert.ok(
        kinds.has(entry.mode) &&
          kinds.get(entry.mode) === entry.type &&
          sha.test(entry.sha),
        'Invalid release input: ' + path
      );
    }
    assert.equal(
      entry.type,
      expectedType,
      'Unexpected release input type: ' + path
    );
    return [entry.mode, entry.type, entry.sha].join(' ');
  }
  return Promise.all(
    [
      ...workflowInputs,
      ...scriptInputs,
      ['apps/desktop/app/src/main/private-update', 'tree'],
    ].map(async ([path, type]) => [path, await identity(path, type)])
  );
}

/**
 * A commit that a person has named. It has to be one that main itself has stood
 * at, not one from a merged branch, and its own checks have to be green. What
 * main has received since doesn't matter.
 */
export async function fixedSource(read, source, tip) {
  assert.match(source, sha);
  assert.match(tip, sha);
  const commits = await read('commits?sha=' + tip + '&per_page=100');
  assert.equal(commits[0].sha, tip);
  const parents = new Map(
    commits.map((commit) => [commit.sha, commit.parents[0]?.sha])
  );
  let commit = tip;
  while (commit && commit !== source) commit = parents.get(commit);
  assert.equal(commit, source, 'Not among the last commits of main itself');
  return greenSource(read, source, true);
}

// The workflow file comes from the tip, everything it runs from the source.
// Both must hold the same release inputs. Otherwise the tip needs checks of
// its own. Identities are compared, because a list of changes is cut off at
// 300 files. A missing input is an error, never "unchanged".
export async function sameReleaseInputs(read, source, tip) {
  assert.match(source, sha);
  assert.match(tip, sha);
  if (source === tip) return;
  const result = await read('compare/' + source + '...' + tip);
  assert.equal(result.status, 'ahead');
  assert.equal(result.behind_by, 0);
  assert.equal(result.merge_base_commit?.sha, source);
  const trees = new Map();
  const before = await releaseInputs(read, source, trees);
  const after = await releaseInputs(read, tip, trees);
  const changed = after
    .filter(([, identity], index) => identity !== before[index][1])
    .map(([path]) => path);
  assert.ok(
    !changed.length,
    'Changed since the last checked commit: ' + changed.join(', ')
  );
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
