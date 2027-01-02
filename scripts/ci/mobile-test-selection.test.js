const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const test = require('node:test');
const { readWorkflow } = require('./workflow-yaml-test-helper');
const { getWorkflowDecision } = require('../../tuturuuu.ts');
const mobile = readWorkflow('mobile.yaml');

test('mobile analysis and every Jest shard cover the React Native workspace and dependencies', () => {
  for (const event of ['pull_request', 'push']) {
    const paths = mobile.on[event].paths;
    for (const file of [
      'apps/mobile-react-native/**',
      'packages/ui/src/sorbet-tokens.json',
      'packages/utils/src/task-finished-lists.ts',
      'packages/habits-core/**',
      'apps/desktop/app/src/shared/apps/logos.ts',
      'bun.lock',
      'package.json',
      '.github/actions/setup-mobile-react-native/**',
    ]) {
      assert.ok(paths.includes(file), file);
      assert.equal(
        getWorkflowDecision({
          workflowName: 'mobile.yaml',
          changedFiles: [file],
          eventName: event,
        }).shouldRun,
        true
      );
    }
    assert.ok(!paths.includes('apps/mobile/**'));
  }
  for (const id of ['quality', 'tests']) {
    const job = mobile.jobs[id];
    assert.ok(
      job.steps.some(
        (step) => step.uses === './.github/actions/setup-mobile-react-native'
      )
    );
    assert.match(job.if, /needs\.check-ci\.outputs\.should_run/);
    assert.doesNotMatch(job.if, /affected_jobs/);
    assert.ok(
      job.steps.some(
        (step) => step['working-directory'] === 'apps/mobile-react-native'
      )
    );
  }
  assert.doesNotMatch(JSON.stringify(mobile), /flutter|secrets\.|dart test/i);
  const install = readFileSync(
    '.github/actions/setup-mobile-react-native/action.yml',
    'utf8'
  );
  assert.match(
    install,
    /bun install --frozen-lockfile --ignore-scripts --filter @tuturuuu\/mobile-react-native/
  );
});

test('zero-based matrix calls each one-based Jest shard once', () => {
  const job = mobile.jobs.tests;
  const shards = job.strategy.matrix.shard;
  const step = job.steps.find((s) => s.name === 'Run test shard');
  assert.equal(step.env.SHARD, '${{ matrix.shard }}');
  for (const [index, shard] of shards.entries()) {
    const run = spawnSync(
      'bash',
      ['-euc', 'bun(){ echo "$@"; }; ' + step.run],
      { env: { SHARD: String(shard) }, encoding: 'utf8' }
    );
    assert.equal(run.status, 0, run.stderr);
    assert.equal(
      run.stdout.trim(),
      `x --no-install jest --runInBand --shard=${index + 1}/${shards.length}`
    );
  }
});

test('the required check fails for missing, skipped, or unsuccessful jobs', () => {
  const gate = mobile.jobs.build.steps[0];
  const success = {
    TEST_RESULT: 'success',
    QUALITY_RESULT: 'success',
    REALTIME_RESULT: 'success',
  };
  const check = (env) => spawnSync('bash', ['-euc', gate.run], { env }).status;
  assert.equal(check(success), 0);
  for (const key of Object.keys(success)) {
    assert.ok(gate.env[key]);
    for (const result of ['failure', 'skipped', 'cancelled', '']) {
      assert.notEqual(check({ ...success, [key]: result }), 0);
    }
  }
});

test('mobile commands use the React Native workspace and cache the shared theme input', () => {
  const root = require('../../package.json').scripts;
  const mobileScripts =
    require('../../apps/mobile-react-native/package.json').scripts;
  const tasks = require('../../apps/mobile-react-native/turbo.json').tasks;
  for (const retired of ['dart-format', 'flutter-analyze', 'flutter-test']) {
    assert.equal(require('../../turbo.json').tasks[retired], undefined);
  }
  for (const task of ['type-check', 'test']) {
    assert.ok(mobileScripts[task]);
    assert.ok(
      tasks[task].inputs.includes(
        '$TURBO_ROOT$/packages/ui/src/sorbet-tokens.json'
      )
    );
  }
  for (const task of [
    'build:android',
    'build:android:dev',
    'build:ios',
    'build:ios:dev',
  ]) {
    assert.equal(root[task], `bun run --cwd apps/mobile-react-native ${task}`);
    assert.match(mobileScripts[task], /^bash distribution\//);
  }
});
