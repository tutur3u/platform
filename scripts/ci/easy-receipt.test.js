const assert = require('node:assert/strict');
const { test } = require('node:test');
const FILE = 'easy-parent-app-build.yaml';
const train = () =>
  import('../../apps/easy-learning-center-react-native/distribution/train.mjs');

test('EASY receipt requires the correct main upload attempt and successful delivery step', async () => {
  const { receipt } = await train();
  const source = 'a'.repeat(40);
  const tip = source;
  const repository = { full_name: 'tutur3u/platform' };
  const artifact = {
    name: 'easy-ios-receipt-7',
    expired: false,
    workflow_run: { id: 42, head_sha: tip },
  };
  const run = {
    id: 42,
    run_attempt: 2,
    repository,
    head_repository: repository,
    head_branch: 'main',
    head_sha: tip,
    path: '.github/workflows/' + FILE,
    event: 'schedule',
  };
  const job = {
    name: 'EASY TestFlight 7 ' + source,
    conclusion: 'success',
    steps: [
      {
        name: 'Upload to internal TestFlight',
        conclusion: 'success',
        completed_at: '2026-12-27T02:45:49Z',
      },
    ],
  };
  const rows = {
    'actions/artifacts?name=easy-ios-receipt-7&per_page=2': {
      total_count: 1,
      artifacts: [artifact],
    },
    'actions/runs/42': run,
    'actions/runs/42/attempts/1/jobs?per_page=100': {
      total_count: 1,
      jobs: [job],
    },
    'actions/runs/42/attempts/2/jobs?per_page=100': {
      total_count: 1,
      jobs: [{ name: 'Android' }],
    },
  };
  const get = (key) => rows[key];
  assert.equal(receipt('7', '', get), source);
  run.event = 'workflow_dispatch';
  const selected = 'f'.repeat(40);
  job.name =
    'EASY TestFlight 7 ' + selected + ' via ' + tip + ' ipa ' + 'a'.repeat(64);
  assert.equal(receipt('7', '', get, 'a'.repeat(64)), selected);
  assert.throws(() => receipt('7', '', get, 'b'.repeat(64)));
  run.event = 'push';
  assert.throws(() => receipt('7', '', get));
  job.name = 'EASY TestFlight 7 ' + source;
  assert.equal(receipt('7', '', get), source);
  run.event = 'schedule';
  for (const [target, key, value] of [
    [artifact, 'expired', true],
    [run, 'head_branch', 'dev'],
    [run, 'event', 'pull_request'],
    [run, 'path', 'other'],
    [job, 'conclusion', 'failure'],
    [job.steps[0], 'conclusion', 'skipped'],
    [job, 'name', 'EASY TestFlight 6 ' + source],
  ]) {
    const original = target[key];
    target[key] = value;
    assert.throws(() => receipt('7', '7:' + source, get));
    target[key] = original;
  }
  const copy = structuredClone(job);
  copy.id = 43;
  rows['actions/runs/42/attempts/2/jobs?per_page=100'].jobs = [copy];
  assert.equal(receipt('7', '', get), source);
  copy.name = 'EASY TestFlight 7 ' + 'c'.repeat(40);
  assert.throws(() => receipt('7', '', get));
  copy.name = job.name;
  copy.steps[0].completed_at = '2026-12-27T02:45:50Z';
  assert.throws(() => receipt('7', '', get), /unique/u);
  const none = () => ({ total_count: 0, artifacts: [] });
  assert.equal(receipt('7', '7:' + source, none), source);
  assert.throws(() => receipt('7', '6:' + source, none));
  assert.throws(() => receipt('7', '', none));
  assert.throws(() => receipt('7', '', () => ({ total_count: 2 })));
});
