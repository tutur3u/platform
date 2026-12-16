const assert = require('node:assert/strict');
const test = require('node:test');
const { lintSelfHostedWorkflows } = require('./self-hosted-policy');
const { readAllWorkflows } = require('./workflow-yaml-test-helper');

const workflows = readAllWorkflows(undefined, { raw: true });

test('all workflow routes select hosted runners or match a reviewed production exception', async () => {
  assert.deepEqual(await lintSelfHostedWorkflows(workflows), []);
});

for (const event of ['pull_request', 'pull_request_target', 'workflow_call']) {
  test(`${event} rejects literal, conditional and matrix self-hosted routes`, async () => {
    for (const job of [
      { 'runs-on': ['self-hosted', 'macOS', 'ARM64'] },
      { 'runs-on': 'tuturuuu-pr-ephemeral' },
      {
        'runs-on':
          "${{ inputs.trusted && 'ttr-selfhosted-studio' || 'ubuntu-latest' }}",
      },
      {
        'runs-on': '${{ matrix.os }}',
        strategy: {
          matrix: {
            os: ['ubuntu-latest'],
            include: [{ os: 'tuturuuu-pr-ephemeral' }],
          },
        },
      },
    ]) {
      assert.equal(
        (
          await lintSelfHostedWorkflows({
            'synthetic.yaml': {
              on: { [event]: null },
              jobs: { validation: job },
            },
          })
        ).length,
        1
      );
    }
  });
}

for (const event of [
  'pull_request',
  'pull_request_target',
  'workflow_call',
  'push',
  'workflow_run',
]) {
  test(`a reviewed dispatch-only workflow rejects an added ${event} trigger`, async () => {
    const file = 'shared-secret-copy.yaml';
    const workflow = structuredClone(workflows[file]);
    workflow.on[event] = null;
    assert.deepEqual(await lintSelfHostedWorkflows({ [file]: workflow }), [
      `${file}:copy-repo-secret: runs-on must select a GitHub-hosted runner`,
      `${file}:copy-meet: runs-on must select a GitHub-hosted runner`,
    ]);
  });
}

test('the mixed-trigger Supabase workflow rejects a protected job without its dispatch gate', async () => {
  const file = 'supabase-production.yaml';
  const workflow = structuredClone(workflows[file]);
  for (const id of ['deploy', 'list-versions']) {
    workflow.jobs[id].if = workflow.jobs[id].if.replace(
      "github.event_name == 'workflow_dispatch' && ",
      ''
    );
  }
  assert.deepEqual(await lintSelfHostedWorkflows({ [file]: workflow }), [
    `${file}:deploy: runs-on must select a GitHub-hosted runner`,
    `${file}:list-versions: runs-on must select a GitHub-hosted runner`,
  ]);
});

test('protected runner admission rejects changes to the reviewed job, repository, ref, condition or labels', async () => {
  const file = 'shared-secret-copy.yaml';
  const id = 'copy-repo-secret';
  const { on, jobs } = workflows[file];
  const job = jobs[id];
  for (const [filename, jobId, candidate] of [
    ['another-workflow.yaml', id, job],
    [file, 'another-job', job],
    [file, id, { ...job, if: undefined }],
    [
      file,
      id,
      { ...job, if: job.if.replace('tutur3u/platform', 'fork/platform') },
    ],
    [
      file,
      id,
      {
        ...job,
        if: job.if.replace('refs/heads/main', 'refs/heads/topic'),
      },
    ],
    [
      file,
      id,
      {
        ...job,
        if: job.if.replace('refs/heads/main', 'refs/heads/production'),
      },
    ],
    [
      file,
      id,
      {
        ...job,
        if: job.if.replace("github.event_name == 'workflow_dispatch' && ", ''),
      },
    ],
    [file, id, { ...job, if: job.if + ' || true' }],
    [file, id, { ...job, 'runs-on': ['self-hosted', 'another-runner'] }],
    [file, id, { ...job, 'runs-on': [...job['runs-on'], 'macOS'] }],
    [file, id, { ...job, 'runs-on': { group: 'tuturuuu-protected' } }],
  ]) {
    assert.deepEqual(
      await lintSelfHostedWorkflows({
        [filename]: { on, jobs: { [jobId]: candidate } },
      }),
      [`${filename}:${jobId}: runs-on must select a GitHub-hosted runner`]
    );
  }
});

test('the secret writer rejects protected routing for staging or for every environment', async () => {
  const file = 'shared-secret-write.yaml';
  const workflow = structuredClone(workflows[file]);
  const job = workflow.jobs.write;
  for (const route of [
    job['runs-on'].replace("== 'production'", "== 'staging'"),
    ['self-hosted', 'tuturuuu-protected'],
  ]) {
    job['runs-on'] = route;
    assert.deepEqual(await lintSelfHostedWorkflows({ [file]: workflow }), [
      `${file}:write: runs-on must select a GitHub-hosted runner`,
    ]);
  }
});

const { evaluateExpression } = require('./github-expression-test-helper');
const {
  mainGateJobs,
  mainGateLabel,
  mainGateRoute,
} = require('./self-hosted-policy');

// Every route context that must stay hosted, plus the one that may not.
function mainGateViolations(route) {
  const violations = [];
  for (const repository of ['tutur3u/platform', 'someone/platform'])
    for (const event_name of [
      'push',
      'pull_request',
      'pull_request_target',
      'merge_group',
      'workflow_dispatch',
      'workflow_run',
      'workflow_call',
      'schedule',
    ])
      for (const ref of [
        'refs/heads/main',
        'refs/heads/production',
        'refs/heads/release-please--branches--main',
        'refs/heads/main-next',
        'refs/heads/feature/main',
        'refs/pull/1/merge',
        'refs/gh-readonly-queue/main/pr-1-0123456789abcdef',
        'refs/tags/main',
      ])
        for (const pool of [mainGateLabel, '', 'ubuntu-latest', undefined]) {
          const labels = [
            evaluateExpression(route, {
              github: { repository, event_name, ref },
              vars: pool === undefined ? {} : { MAIN_GATE_RUNNER_POOL: pool },
            }),
          ].flat();
          const trusted =
            repository === 'tutur3u/platform' &&
            event_name === 'push' &&
            ref === 'refs/heads/main' &&
            pool === mainGateLabel;
          const expected = trusted
            ? ['self-hosted', mainGateLabel]
            : ['ubuntu-latest'];
          if (JSON.stringify(labels) !== JSON.stringify(expected))
            violations.push(
              `${repository} ${event_name} ${ref} pool=${pool}: ${JSON.stringify(labels)}`
            );
        }
  return violations;
}

test('main-gate jobs use the pool only for tutur3u/platform main pushes', () => {
  assert.deepEqual([...mainGateJobs], ['type-check.yaml:type-check']);
  assert.equal(
    workflows['turbo-unit-tests.yaml'].jobs['test-shards']['runs-on'],
    'ubuntu-latest'
  );
  for (const key of mainGateJobs) {
    const [file, id] = key.split(':');
    const route = workflows[file].jobs[id]['runs-on'];
    assert.equal(route, mainGateRoute, key);
    assert.deepEqual(mainGateViolations(route), [], key);
  }
});

test('unit shards stay hosted until their macOS parity is shown', async () => {
  const workflow = workflows['turbo-unit-tests.yaml'];
  const job = { ...workflow.jobs['test-shards'], 'runs-on': mainGateRoute };
  assert.deepEqual(
    await lintSelfHostedWorkflows({
      'turbo-unit-tests.yaml': {
        on: workflow.on,
        jobs: { 'test-shards': job },
      },
    }),
    [
      'turbo-unit-tests.yaml:test-shards: runs-on must select a GitHub-hosted runner',
    ]
  );
});

test('the route check flags pull request, merge queue and non-main routes', () => {
  for (const broken of [
    mainGateRoute.replace("github.event_name == 'push' && ", ''),
    mainGateRoute.replace("github.ref == 'refs/heads/main' && ", ''),
    mainGateRoute.replace("== 'push'", "!= 'pull_request'"),
    mainGateRoute.replace("'refs/heads/main'", "'refs/heads/production'"),
    mainGateRoute.replace(
      ' || \'["ubuntu-latest"]\'',
      ' || \'["self-hosted","tuturuuu-main-gates"]\''
    ),
    mainGateRoute.replace("github.repository == 'tutur3u/platform' && ", ''),
    mainGateRoute.replace(
      "vars.MAIN_GATE_RUNNER_POOL == 'tuturuuu-main-gates' && ",
      ''
    ),
    mainGateRoute.replace(
      "vars.MAIN_GATE_RUNNER_POOL == 'tuturuuu-main-gates'",
      "vars.MAIN_GATE_RUNNER_POOL != ''"
    ),
  ]) {
    assert.notEqual(broken, mainGateRoute);
    assert.notDeepEqual(mainGateViolations(broken), []);
  }
});

test('main-gate admission rejects other jobs, triggers, labels and route edits', async () => {
  for (const key of mainGateJobs) {
    const [file, id] = key.split(':');
    const workflow = workflows[file];
    const job = workflow.jobs[id];
    const reject = async (filename, jobId, candidate, on = workflow.on) =>
      assert.deepEqual(
        await lintSelfHostedWorkflows({
          [filename]: { on, jobs: { [jobId]: candidate } },
        }),
        [`${filename}:${jobId}: runs-on must select a GitHub-hosted runner`],
        `${filename}:${jobId}`
      );
    await reject('another-workflow.yaml', id, job);
    await reject(file, 'another-job', job);
    for (const on of [
      'push',
      ['push'],
      null,
      { ...workflow.on, workflow_call: null },
      { ...workflow.on, workflow_run: { workflows: ['CI'] } },
      { ...workflow.on, pull_request_target: null },
      { ...workflow.on, schedule: [{ cron: '0 0 * * *' }] },
      { ...workflow.on, push: { branches: ['*'] } },
      { ...workflow.on, push: { branches: ['Main'] } },
      { ...workflow.on, push: { branches: ['[mM]ain'] } },
      { ...workflow.on, push: { branches: ['ma?n'] } },
      { ...workflow.on, push: { branches: ['**/*'] } },
      { ...workflow.on, push: { branches: ['**/Main'] } },
      { ...workflow.on, push: { branches: ['Main?'] } },
      { ...workflow.on, push: { branches: ['Mainx?'] } },
      { ...workflow.on, push: { branches: ['M?ain'] } },
      { ...workflow.on, push: { branches: ['\\Main'] } },
      { ...workflow.on, push: { branches: [null] } },
      { ...workflow.on, push: { 'branches-ignore': ['feature/**'] } },
      { ...workflow.on, push: {} },
    ])
      await reject(file, id, job, on);
    for (const route of [
      ['self-hosted', mainGateLabel],
      mainGateRoute.replace("github.event_name == 'push' && ", ''),
      mainGateRoute.replace(mainGateLabel + '"]', mainGateLabel + '","macOS"]'),
      mainGateRoute.replace(
        "'refs/heads/main'",
        "'refs/heads/main' || github.event_name == 'merge_group'"
      ),
    ])
      await reject(file, id, { ...job, 'runs-on': route });
  }
});
