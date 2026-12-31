const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const FILE = 'easy-parent-app-build.yaml';
const APP = 'apps/easy-learning-center-react-native';
const root = path.resolve(__dirname, '../..');
const train = () =>
  import('../../apps/easy-learning-center-react-native/distribution/train.mjs');
test('EASY holds require a reason and expire at an exact UTC second', async () => {
  const { checkHold } = await train();
  const until = '2026-12-28T01:00:00Z';
  const hold = JSON.stringify({ until, reason: 'maintenance' });
  assert.equal(checkHold(hold, Date.parse(until) - 1), true);
  assert.equal(checkHold(hold, Date.parse(until)), false);
  assert.equal(checkHold(''), false);
  for (const value of [
    'oops',
    '{}',
    JSON.stringify({ until, reason: '  ' }),
    JSON.stringify({ until: '2026-02-31T00:00:00Z', reason: 'hold' }),
  ])
    assert.throws(() => checkHold(value));
});

test('an active hold exits cleanly before admission, planning or reservation', () => {
  const { execFileSync } = require('node:child_process');
  const script = path.join(root, APP, 'distribution/train.mjs');
  for (const args of [['--current'], [], ['--attempt']]) {
    const result = execFileSync(process.execPath, [script, ...args], {
      encoding: 'utf8',
      env: {
        EASY_RELEASE_HOLD: JSON.stringify({
          until: '9999-12-31T23:59:59Z',
          reason: 'maintenance',
        }),
      },
    });
    assert.match(result, /Skipping EASY delivery/u);
  }
});

test('an active hold hands on only its end for the named step', () => {
  const { execFileSync } = require('node:child_process');
  const folder = fs.mkdtempSync(
    path.join(require('node:os').tmpdir(), 'easy-')
  );
  const output = path.join(folder, 'output');
  const until = '9999-12-31T23:59:59Z';
  try {
    execFileSync(
      process.execPath,
      [path.join(root, APP, 'distribution/train.mjs'), '--current'],
      {
        env: {
          EASY_RELEASE_HOLD: JSON.stringify({ until, reason: 'maintenance' }),
          GITHUB_OUTPUT: output,
        },
      }
    );
    assert.equal(fs.readFileSync(output, 'utf8'), `hold=${until}\n`);
  } finally {
    fs.rmSync(folder, { recursive: true });
  }
});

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
  run.event = 'push';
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

test('EASY skips a moved main and refuses unknown revisions', async () => {
  const { current } = await train();
  const tip = 'a'.repeat(40);
  assert.ok(current(tip, tip));
  assert.equal(current(tip, 'b'.repeat(40)), false);
  assert.throws(() => current(tip, undefined));
});

test('EASY ignores unrelated workspace edits and follows nested packages, patches and removals', async () => {
  const { affected, inputs } = await train();
  const lock = {
    workspaces: {
      [APP]: { name: 'easy', dependencies: { shared: 'workspace:*' } },
      'packages/shared': { name: 'shared', dependencies: { widget: '1' } },
      'packages/other': { name: 'other' },
    },
    packages: {
      shared: ['shared@workspace:packages/shared'],
      widget: ['widget@1', '', { dependencies: { color: '1' } }],
      'widget/color': ['color@1'],
      other: ['other@1'],
    },
    patchedDependencies: { 'color@1': 'patches/color.patch' },
  };
  const compare = (files, previous = lock) =>
    affected(
      'old',
      'new',
      lock,
      () => ({ files, status: 'ahead', merge_base_commit: { sha: 'old' } }),
      () => previous
    );
  assert.equal(compare([{ filename: 'packages/other/test.ts' }]), false);
  assert.equal(
    compare([{ filename: 'new', previous_filename: APP + '/old' }]),
    true
  );
  assert.equal(compare([{ filename: 'packages/shared/index.ts' }]), true);
  assert.equal(compare([{ filename: 'patches/color.patch' }]), true);
  const old = structuredClone(lock);
  old.packages.other = ['other@0'];
  assert.equal(compare([{ filename: 'bun.lock' }], old), false);
  old.packages['widget/color'] = ['color@0'];
  assert.equal(compare([{ filename: 'bun.lock' }], old), true);
  assert.throws(() => compare(Array(300).fill({ filename: 'unrelated' })));
  assert.equal(affected('same', 'same', null, assert.fail, assert.fail), false);
  const { parseBunLock } = await import('./lockfile-workspace-delta.ts');
  const real = inputs(
    parseBunLock(fs.readFileSync(path.join(root, 'bun.lock'), 'utf8'))
  );
  assert.ok(real.paths.includes(APP));
  assert.ok(real.packages.some(([name]) => name === 'expo'));
});

test('wide comparisons read complete Git trees for EASY and skip unrelated changes', async () => {
  const { treeDiff } = await train();
  const old = 'a'.repeat(40),
    tip = 'b'.repeat(40),
    same = 'c'.repeat(40);
  const read = (path) => ({
    truncated: false,
    tree: [
      { path: 'apps', sha: same },
      { path: 'easy', sha: same },
      { path: 'bun.lock', sha: path.endsWith(old) ? old : tip },
    ],
  });
  assert.deepEqual(treeDiff(['apps/easy', 'bun.lock'], old, tip, read), [
    'bun.lock',
  ]);
  assert.throws(() =>
    treeDiff(['apps/easy'], old, tip, () => ({ truncated: true }))
  );
});

test('EASY rejects unresolved Apple deliveries before planning or retry, even without a receipt', async () => {
  const { unused } = await train();
  const empty = { total_count: 0, artifacts: [] };
  unused('8', () => empty);
  for (const kind of ['attempt', 'receipt']) {
    const read = (path) =>
      path.includes('easy-ios-' + kind + '-8')
        ? { total_count: 1, artifacts: [{}] }
        : empty;
    assert.throws(() => unused('8', read), /Reconcile/u);
  }
  assert.throws(() => unused('8', () => ({})));
  assert.throws(() => unused('', () => empty));
});
