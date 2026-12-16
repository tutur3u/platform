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
