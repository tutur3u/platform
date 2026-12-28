const { test } = require('node:test');
const assert = require('node:assert/strict');
const { compare, receipt, fingerprint } = require('./root-queue-comparison.js');
const head = 'a'.repeat(40),
  base = 'b'.repeat(40);
const indexes = [0, 1, 2, 3];
const env = {};
for (const i of indexes) {
  env['S' + i] = i + '-' + 'c'.repeat(64);
  env['F' + i] = 'f'.repeat(128);
}
const local = receipt(env);
const repo = { id: 536896722, full_name: 'tutur3u/platform' };
function fixture() {
  const job = (name, steps = []) => ({
    name,
    run_id: 42,
    head_sha: head,
    run_attempt: 1,
    conclusion: 'success',
    steps: steps.map((name) => ({ name, conclusion: 'success' })),
  });
  const jobs = [
    job('Queue verdict: Test'),
    job('Root script tests (24)', [
      'Require all root script shards from one plan',
    ]),
    job('Root inputs ' + local),
    ...indexes.map((i) =>
      job('Root script shard (' + i + ')', [
        'Check out code',
        'Setup bun',
        'Lint self-hosted runner boundaries',
        'Install dependencies',
        'Verify script-test prerequisites',
        'Run root script shard',
        'Measure root inputs',
      ])
    ),
  ];
  const run = {
    id: 42,
    workflow_id: 137637844,
    head_sha: head,
    path: '.github/workflows/turbo-unit-tests.yaml',
    repository: repo,
    head_repository: repo,
    event: 'merge_group',
    status: 'completed',
    conclusion: 'success',
    run_attempt: 1,
    head_branch: 'gh-readonly-queue/main/pr-123-' + base,
  };
  const commit = { sha: head, parents: [{ sha: base }] };
  const read = async (path) => {
    if (path === 'commits/' + head) return commit;
    if (
      path ===
      'actions/workflows/turbo-unit-tests.yaml/runs?event=merge_group&head_sha=' +
        head +
        '&per_page=2'
    )
      return { total_count: 1, workflow_runs: [run] };
    assert.equal(path, 'actions/runs/42/attempts/1/jobs?per_page=100');
    return { jobs, total_count: jobs.length };
  };
  return { head, base, local, read, jobs, run, commit };
}
test('compares four fresh shards and reports differing event inputs', async () => {
  const f = fixture();
  f.jobs[2].name = f.jobs[2].name.slice(0, -64) + '0'.repeat(64);
  assert.equal(
    await compare(f),
    'plan matched, runtime and command matched, event context differed'
  );
});
test('ambiguous, incomplete and repeated evidence cannot match', async () => {
  for (const change of [
    (f) => f.commit.parents.push({ sha: base }),
    (f) => f.run.run_attempt++,
    (f) => f.run.workflow_id++,
    (f) => (f.run.head_sha = base),
    (f) => f.jobs.shift(),
    (f) => (f.jobs[5].conclusion = 'failure'),
    (f) =>
      (f.read = async () => {
        throw Error('offline');
      }),
    (f) => {
      const read = f.read;
      f.read = async (path) => {
        const result = await read(path);
        if (result.jobs) result.total_count = 101;
        return result;
      };
    },
    (f) => {
      const read = f.read;
      f.read = async (path) => {
        const result = await read(path);
        if (result.workflow_runs) result.total_count = 2;
        return result;
      };
    },
    (f) => (f.run.head_repository = { ...repo, id: 321 }),
    (f) => (f.run.path = 'other'),
    (f) => (f.run.head_branch = 'main'),
    (f) => (f.run.event = 'push'),
    (f) => (f.run.conclusion = 'failure'),
    (f) => (f.jobs[0].conclusion = 'skipped'),
    (f) => (f.jobs[3].steps[5].conclusion = 'skipped'),
    (f) => f.jobs.pop(),
    (f) => f.jobs.push(f.jobs[3]),
    (f) => f.jobs[4].run_attempt++,
    (f) => (f.jobs[4].head_sha = base),
    (f) => (f.jobs[2].name = 'Root inputs malformed'),
  ]) {
    const f = fixture();
    change(f);
    await assert.rejects(compare(f));
  }
  assert.throws(() => receipt({ ...env, S2: env.S0 }));
  assert.throws(() => receipt({ ...env, F1: '' }));
});
test('tool versions, command and event differences are visible separately', () => {
  const e = {
    RUNNER_OS: 'Linux',
    RUNNER_ARCH: 'X64',
    ImageOS: 'ubuntu',
    ImageVersion: '1',
    NODE_PATH: '/node',
    GITHUB_SHA: head,
    GITHUB_REPOSITORY: repo.full_name,
    GITHUB_EVENT_NAME: 'push',
    SHARD: '0',
  };
  const a = fingerprint(e, () => '1');
  assert.notEqual(a.slice(0, 64), fingerprint(e, () => '2').slice(0, 64));
  assert.notEqual(
    a.slice(0, 64),
    fingerprint({ ...e, SHARD: '1' }, () => '1').slice(0, 64)
  );
  assert.notEqual(
    a.slice(64),
    fingerprint({ ...e, GITHUB_EVENT_NAME: 'merge_group' }, () => '1').slice(64)
  );
});
