const assert = require('node:assert/strict');
const test = require('node:test');
const {
  cacheAction,
  cacheBindings,
} = require('./turbo-unit-cache-test-helper');
const {
  cachePermissions,
  identified,
} = require('./snapshot-workflow-controls');

function cacheInputs(t, github, jobId = 'test-shards') {
  const { steps } = cacheBindings(t, github, jobId);
  const consumers = steps.filter((step) => step.uses === cacheAction);
  assert.equal(consumers.length, 2);
  return consumers.map((step) =>
    ['api', 'team', 'token', 'signature-key'].map((key) => step.with[key] ?? '')
  );
}

for (const [event_name, ref, actor = 'maintainer'] of [
  ['push', 'refs/heads/main'],
  ['workflow_dispatch', 'refs/heads/main'],
  ['push', 'refs/heads/production'],
  ['workflow_dispatch', 'refs/heads/production'],
  ['workflow_dispatch', 'refs/heads/Main'],
  ['Push', 'refs/heads/main'],
  ['workflow_dispatch', 'refs/heads/MAIN'],
  ['push', 'refs/heads/Production'],
  ['workflow_dispatch', 'refs/tags/main'],
  ['pull_request', 'refs/pull/1/merge'],
  ['merge_group', 'refs/heads/gh-readonly-queue/main/example'],
  ['pull_request_target', 'refs/heads/main'],
  ['workflow_run', 'refs/heads/main'],
  ['push', 'refs/heads/main', 'dependabot[bot]'],
  ['workflow_dispatch', 'refs/heads/production', 'dependabot[bot]'],
]) {
  test(`unit cache stays local for ${event_name} ${ref} by ${actor}`, (t) => {
    const github = { event_name, ref, actor };
    const local = [
      ['', '', '', ''],
      ['', '', '', ''],
    ];
    assert.deepEqual(cacheInputs(t, github), local);
    if (event_name === 'pull_request' || event_name === 'merge_group') {
      assert.deepEqual(cacheInputs(t, github, 'test-shards-pr'), local);
    }
  });
}

test('only isolated main jobs can sign task snapshots', () => {
  for (const file of [
    'turbo-unit-tests.yaml',
    'type-check.yaml',
    'app-builds-affected.yaml',
  ]) {
    const { jobs } = require('./workflow-yaml-test-helper').readWorkflow(file);
    for (const [id, job] of Object.entries(jobs)) {
      if (
        !['publish-snapshots', 'mirror-snapshots', ...identified].includes(id)
      ) {
        assert.doesNotMatch(
          JSON.stringify(job),
          /secrets\.TURBO_|turbo-setup-cache/
        );
        continue;
      }
      assert.equal(job.environment, 'turbo-cache-main');
      assert.equal(job['runs-on'], 'ubuntu-latest');
      assert.deepEqual(job.permissions, cachePermissions(file, id));
      for (const guard of [
        "github.event_name != 'merge_group'",
        "github.ref == 'refs/heads/main'",
        "github.repository == 'tutur3u/platform'",
        'github.run_attempt == 1',
        "github.actor != 'dependabot[bot]'",
        "github.triggering_actor != 'dependabot[bot]'",
      ])
        assert.ok(job.if.includes(guard));
      assert.doesNotMatch(
        JSON.stringify(job),
        /cache\/restore|bun install|secrets: inherit/
      );
      assert.equal(job.steps[0].with['persist-credentials'], false);
      assert.equal(job.steps[0].with.ref, '${{ github.sha }}');
      if (identified.includes(id)) {
        assert.equal(file, 'type-check.yaml');
        assert.doesNotMatch(JSON.stringify(job), /SIGNING_KEY|WORKER_TOKEN/);
        const holders = job.steps.filter((s) =>
          JSON.stringify(s).includes('secrets.')
        );
        assert.deepEqual(
          holders.map((s) => s.id),
          [id === 'stop-shared-cache' ? 'stop' : 'write']
        );
        continue;
      }
      if (id === 'mirror-snapshots') {
        assert.equal(job.needs, 'publish-snapshots');
        assert.match(job.if, /github\.event_name == 'push'/);
        assert.doesNotMatch(JSON.stringify(job), /SIGNING_KEY/);
        const transfer = job.steps.find((s) => s.id === 'roundtrip');
        assert.equal(transfer.if, "steps.window.outputs.ready == 'true'");
        assert.match(transfer.run, /pilot.js roundtrip/);
        continue;
      }
      assert.doesNotMatch(
        JSON.stringify(job),
        /SNAPSHOT_ACCESS|SNAPSHOT_WORKER_TOKEN|SNAPSHOT_METHOD/
      );
      assert.equal(
        job.steps.filter((x) =>
          JSON.stringify(x).includes('TURBO_SNAPSHOT_SIGNING_KEY')
        ).length,
        1
      );
      assert.match(
        job.steps.find((x) => x.id === 'signed').env.SNAPSHOT_SIGNING_KEY,
        /secrets\.TURBO_SNAPSHOT_SIGNING_KEY/
      );
    }
    assert.ok(jobs['publish-snapshots']);
  }
});

test('the Type Check pilot cannot enable other jobs or feed release evidence', () => {
  const { readWorkflow } = require('./workflow-yaml-test-helper');
  const { evaluateExpression } = require('./github-expression-test-helper');
  const vars = {
    TURBO_PILOT_PUBLIC_KEY: 'test',
    TURBO_SNAPSHOT_PUBLIC_KEY: 'stale',
    TURBO_SNAPSHOT_TRANSFER: 'enabled',
    TURBO_SNAPSHOT_PROBE_RUN: '42',
    TURBO_CACHE_WRITER: 'enabled',
  };
  for (const event_name of ['push', 'workflow_dispatch']) {
    const github = {
      event_name,
      ref: 'refs/heads/main',
      repository: 'tutur3u/platform',
      actor: 'owner',
      triggering_actor: 'owner',
      run_attempt: 1,
      run_number: 42,
      event: {},
    };
    const needs = {
      changes: { outputs: { code: 'true' } },
      affected: { outputs: { apps: '["web"]' } },
      'type-check': { result: 'success', outputs: { candidate: '1' } },
      'publish-snapshots': {
        result: 'success',
        outputs: { signed: '1', results: 'a' },
      },
      'watch-snapshots': {
        outputs: { verdict: 'turbo-watch-type-check-stop' },
      },
    };
    for (const file of [
      'turbo-unit-tests.yaml',
      'app-builds-affected.yaml',
      'type-check.yaml',
      'turbo-cache-closed-check.yaml',
    ]) {
      const { jobs } = readWorkflow(file);
      assert.equal(jobs['recover-snapshots'], undefined);
      if (file !== 'type-check.yaml')
        assert.equal(jobs['mirror-snapshots'], undefined);
      for (const [id, job] of Object.entries(jobs)) {
        if (job.environment || id === 'fetch-snapshots') {
          assert.equal(
            Boolean(evaluateExpression(job.if, { github, vars, needs })),
            file === 'type-check.yaml' &&
              !['fetch-snapshots', ...identified].includes(id) &&
              event_name === 'push',
            file + ' ' + id
          );
        }
      }
    }
  }
  const jobs = readWorkflow('type-check.yaml').jobs;
  assert.equal(
    jobs['type-check'].steps
      .find((s) => s.id === 'compile')
      .env.TURBO_FORCE.includes('TURBO_PILOT_PUBLIC_KEY'),
    true
  );
  assert.equal(jobs['compare-snapshots'].environment, undefined);
  assert.doesNotMatch(JSON.stringify(jobs['compare-snapshots']), /secrets\./);
  assert.doesNotMatch(
    JSON.stringify(jobs['queue-verdict']),
    /compare-snapshots|mirror-snapshots/
  );
});

test('the comparison reports setup separately and rejects incomplete measurements', () => {
  const { timing } = require('./turbo-snapshot-pilot');
  const env = { FRESH_MS: '300', TRANSPORT_MS: '20', SETUP_START_MS: '100' };
  assert.deepEqual(timing(env, 150, 250), { setup: 50, saved: 180 });
  for (const key of Object.keys(env)) {
    for (const value of [
      undefined,
      '',
      ' ',
      '-1',
      'NaN',
      'Infinity',
      '1.5',
      '9007199254740992',
    ])
      assert.throws(
        () => timing({ ...env, [key]: value }, 150, 250),
        /Invalid comparison timing/
      );
  }
  assert.throws(() => timing(env, 50, 250));
  assert.throws(() => timing(env, 150, 149));
});

test('disabled probes select exactly one credential set on the first main attempt', () => {
  const { readWorkflow } = require('./workflow-yaml-test-helper');
  const { evaluateExpression } = require('./github-expression-test-helper');
  const job = readWorkflow('turbo-cache-closed-check.yaml').jobs.verify;
  const github = {
    event_name: 'workflow_dispatch',
    ref: 'refs/heads/main',
    repository: 'tutur3u/platform',
    run_attempt: 1,
    run_number: 42,
  };
  for (const [positive, negative, expected] of [
    ['42', '', 'ACCESS_ID'],
    ['', '42', 'EXPIRED_ID'],
    ['42', '42', ''],
    ['', '', ''],
    ['', '41', ''],
  ]) {
    const vars = {
      TURBO_SNAPSHOT_PROBE_RUN: positive,
      TURBO_DENIAL_RUN: negative,
      TURBO_PILOT_PUBLIC_KEY: '',
      TURBO_SNAPSHOT_TRANSFER: '',
    };
    const selected = (context) =>
      evaluateExpression(job.if, context)
        ? job.steps
            .filter((step) => step.env && evaluateExpression(step.if, context))
            .map((step) => Object.keys(step.env)[0])
        : [];
    assert.deepEqual(selected({ github, vars }), expected ? [expected] : []);
    for (const change of [
      { run_attempt: 2 },
      { ref: 'refs/heads/other' },
      { event_name: 'pull_request' },
    ])
      assert.deepEqual(
        selected({ github: { ...github, ...change }, vars }),
        []
      );
    assert.deepEqual(
      selected({
        github,
        vars: { ...vars, TURBO_SNAPSHOT_TRANSFER: 'enabled' },
      }),
      []
    );
  }
});
