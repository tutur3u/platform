const assert = require('node:assert/strict');
const test = require('node:test');
const { readWorkflow } = require('./workflow-yaml-test-helper');
const { runWorkflowGate } = require('./workflow-gate-test-helper');

const producer = readWorkflow('turbo-unit-tests.yaml');
const consumer = readWorkflow('codecov.yaml');
const rawProducer = readWorkflow('turbo-unit-tests.yaml', { raw: true });
const enabled = () => ({
  result: 'success',
  outputs: { should_run: 'true', run_checks: 'true' },
});
function admitted(job, needs, cancelled = false, event = 'push', pr = {}) {
  const code = job.if
    .replace(/^\$\{\{\s*|\s*\}\}$/g, '')
    .replace(/needs\.([a-z-]+)/g, (_, id) => `needs['${id}']`)
    .replace(
      /github\.event\.pull_request\.labels\.\*\.name/g,
      'github.event.pull_request.labels.map((label) => label.name)'
    );
  return Function(
    'needs',
    'cancelled',
    'github',
    'contains',
    'startsWith',
    `return (${code});`
  )(
    needs,
    () => cancelled,
    {
      event_name: event,
      event:
        event === 'pull_request'
          ? {
              pull_request: {
                draft: false,
                labels: [{ name: 'ready-for-ci' }],
                ...pr,
              },
            }
          : {},
    },
    (values, value) => values.includes(value),
    (value, prefix) => String(value).startsWith(prefix)
  );
}
function gate(job, env) {
  return runWorkflowGate(job, {
    CHANGES_RESULT: 'success',
    CODE: 'true',
    ...env,
  }).status;
}

test('one coverage-enabled shard command owns both signals without retry', () => {
  const commands = [
    ...Object.values(producer.jobs),
    ...Object.values(consumer.jobs),
  ]
    .flatMap((job) => job.steps || [])
    .map((step) => step.with?.command || step.run || '')
    .filter((command) => command.includes('run-test-shard.js'));
  // One command per variant (pull request, other events); exactly one runs.
  assert.equal(commands.length, 2);
  assert.equal(commands[0], commands[1]);
  assert.match(
    commands[0],
    /^node scripts\/ci\/run-test-shard\.js \$\{\{ matrix\.shard \}\} \$\{\{ needs\.changes\.outputs\.test_shard_count \}\} --coverage$/
  );
  const shards = producer.jobs['test-shards'];
  assert.equal(shards['timeout-minutes'], 30);
  assert.equal(shards.strategy['fail-fast'], false);
  assert.equal(
    shards.strategy.matrix.shard,
    '${{ fromJSON(needs.changes.outputs.test_shards) }}'
  );
  assert.deepEqual(Object.keys(shards.env).sort(), [
    'NEXT_PUBLIC_PROXY_API_KEY',
    'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
    'NEXT_PUBLIC_SUPABASE_URL',
    'PROXY_API_KEY',
    'SUPABASE_SECRET_KEY',
  ]);
  assert.ok(shards.steps.every((step) => !step.env?.CI_RETRY_MAX_ATTEMPTS));
  assert.equal(producer.jobs['duplicate-validation'], undefined);
  assert.equal(consumer.jobs['test-shards'], undefined);
});

test('both switchboard entries independently admit the shared execution', () => {
  for (const [unit, coverage] of [
    [true, true],
    [true, false],
    [false, true],
    [false, false],
  ]) {
    const needs = {
      changes: { result: 'success', outputs: { code: 'true' } },
      'check-ci': enabled(),
      'coverage-check-ci': enabled(),
    };
    needs['check-ci'].outputs.should_run = String(unit);
    needs['coverage-check-ci'].outputs.should_run = String(coverage);
    assert.equal(
      admitted(producer.jobs['test-shards'], needs),
      unit || coverage
    );
    assert.equal(admitted(producer.jobs['test-shards'], needs, true), false);
    assert.equal(
      admitted(producer.jobs['test-shards'], needs, false, 'pull_request'),
      false
    );
    assert.equal(
      admitted(producer.jobs['test-shards-pr'], needs, false, 'pull_request'),
      unit || coverage
    );
    assert.equal(admitted(producer.jobs['test-shards-pr'], needs), false);
    for (const pr of [{ draft: true }, { labels: [] }]) {
      assert.equal(
        admitted(
          rawProducer.jobs['test-shards-pr'],
          needs,
          false,
          'pull_request',
          pr
        ),
        false
      );
    }
    for (const code of ['false', '', 'garbage']) {
      needs.changes.outputs.code = code;
      assert.equal(admitted(producer.jobs['test-shards'], needs), false);
      assert.equal(
        admitted(producer.jobs['test-shards-pr'], needs, false, 'pull_request'),
        false
      );
    }
    needs.changes.outputs.code = 'true';
    for (const id of ['check-ci', 'coverage-check-ci']) {
      const failed = {
        changes: { result: 'success', outputs: { code: 'true' } },
        'check-ci': enabled(),
        'coverage-check-ci': enabled(),
      };
      failed[id].result = 'failure';
      failed[
        id === 'check-ci' ? 'coverage-check-ci' : 'check-ci'
      ].outputs.run_checks = 'false';
      assert.equal(admitted(producer.jobs['test-shards'], failed), false);
    }
  }
  assert.equal(
    producer.jobs['check-ci'].with.workflow_name,
    'turbo-unit-tests.yaml'
  );
  assert.equal(
    producer.jobs['coverage-check-ci'].with.workflow_name,
    'codecov.yaml'
  );
});

test('original check names fail closed on red, cancelled, missing or skipped results', () => {
  assert.equal(producer.name, 'Test');
  assert.equal(producer.jobs.build.name, 'Unit Tests (24)');
  assert.match(producer.jobs['test-shards'].name, /^Unit test shard/);
  assert.equal(producer.jobs['coverage-shards'], undefined);
  assert.equal(
    producer.jobs['coverage-result'].name,
    'Run tests and collect coverage'
  );
  const jobs = [
    [
      producer.jobs.build,
      {
        UNIT_PARTS: JSON.stringify(
          Object.fromEntries(
            Array.from({ length: 6 }, (_, i) => [`shard${i}`, 'passed'])
          )
        ),
        TEST_RESULT: 'success',
        ROOT_SCRIPT_RESULT: 'success',
        RUST_QUALIFICATION_REQUIRED: 'false',
      },
    ],
    [
      producer.jobs['coverage-result'],
      {
        TEST_RESULT: 'success',
        UPLOAD_RESULT: 'success',
      },
    ],
  ];
  for (const [job, env] of jobs) {
    assert.equal(gate(job, env), 0);
    for (const key of Object.keys(env).filter((key) =>
      key.endsWith('_RESULT')
    )) {
      for (const state of ['failure', 'cancelled', 'skipped', '']) {
        assert.notEqual(gate(job, { ...env, [key]: state }), 0);
      }
    }
  }
  for (const state of ['failure', 'cancelled', 'skipped']) {
    const needs = {
      changes: { result: 'success', outputs: { code: 'true' } },
      'coverage-check-ci': enabled(),
      'test-shards': { result: state },
      'test-shards-pr': { result: 'skipped' },
    };
    assert.equal(admitted(producer.jobs['coverage-result'], needs), true);
    assert.equal(admitted(producer.jobs['coverage-upload'], needs), false);
  }
});

test('coverage artifacts stay in the same run and consumer cannot execute tests', () => {
  assert.deepEqual(Object.keys(consumer.on), ['workflow_call']);
  assert.equal(
    consumer.concurrency,
    undefined,
    'caller owns cancellation, avoiding a colliding lock'
  );
  const call = producer.jobs['coverage-upload'];
  assert.equal(call.uses, './.github/workflows/codecov.yaml');
  assert.ok(call.needs.includes('test-shards'));
  assert.ok(call.needs.includes('test-shards-pr'));
  assert.deepEqual(Object.keys(call.secrets), ['CODECOV_TOKEN']);
  const upload = producer.jobs['test-shards'].steps.find((step) =>
    step.uses?.startsWith('actions/upload-artifact@')
  );
  assert.equal(upload.with['if-no-files-found'], 'error');
  assert.match(upload.with.name, /^coverage-shard-/);
  const download = consumer.jobs.test.steps.find((step) =>
    step.uses?.startsWith('actions/download-artifact@')
  );
  assert.equal(download.with.pattern, 'coverage-shard-*');
  assert.equal(download.with['merge-multiple'], true);
  assert.equal(download.with['run-id'], undefined);
  assert.ok(
    consumer.jobs.test.steps.some((step) =>
      step.uses?.startsWith('codecov/codecov-action@')
    )
  );
  assert.ok(
    consumer.jobs.test.steps.every((step) => !step.run && !step.with?.command)
  );
});

test('shared preflight retains release relevance, least privilege and release-only skips', () => {
  assert.deepEqual(producer.permissions, { contents: 'read' });
  for (const [id, name] of [
    ['check-ci', 'turbo-unit-tests.yaml'],
    ['coverage-check-ci', 'codecov.yaml'],
  ]) {
    const job = producer.jobs[id];
    assert.equal(job.uses, './.github/workflows/ci-check.yml');
    assert.deepEqual(job.with, {
      workflow_name: name,
      check_release_only: true,
    });
    assert.deepEqual(job.permissions, {
      actions: 'read',
      contents: 'read',
      deployments: 'read',
    });
  }
  for (const output of ['should_run', 'run_checks']) {
    const needs = {
      'check-ci': enabled(),
      changes: { result: 'success', outputs: { code: 'true' } },
      'coverage-check-ci': enabled(),
      'test-shards': { result: 'success' },
      'test-shards-pr': { result: 'skipped' },
    };
    needs['check-ci'].outputs[output] = 'false';
    needs['coverage-check-ci'].outputs[output] = 'false';
    for (const id of [
      'test-shards',
      'build',
      'coverage-upload',
      'coverage-result',
    ]) {
      assert.equal(
        admitted(producer.jobs[id], needs),
        false,
        `${id}/${output}`
      );
    }
  }
  assert.ok(producer.jobs.build.needs.includes('root-script-tests'));
  assert.ok(producer.jobs.build.needs.includes('backend-source-qualification'));
});
