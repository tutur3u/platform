const assert = require('node:assert/strict');
const test = require('node:test');
const {
  lintSelfHostedWorkflows,
  protectedProductionJobs,
} = require('./self-hosted-policy');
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

test('production migrations and version listing require hosted Ubuntu', async () => {
  const file = 'supabase-production.yaml';
  const workflow = structuredClone(workflows[file]);
  assert.equal(
    workflow.jobs.deploy.if,
    "github.repository == 'tutur3u/platform' && ((github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/production' && inputs.list_only != true) || (github.event_name == 'workflow_run' && github.ref == 'refs/heads/main')) && needs.evaluate-prerequisites.outputs.trusted_trigger == 'true' && needs.evaluate-prerequisites.outputs.should_deploy == 'true'"
  );
  assert.equal(
    workflow.jobs['list-versions'].if,
    "${{ github.repository == 'tutur3u/platform' && github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main' && inputs.list_only == true }}"
  );
  for (const id of ['deploy', 'list-versions']) {
    const job = workflow.jobs[id];
    assert.equal(job['runs-on'], 'ubuntu-latest');
    assert.equal(job.environment, 'supabase-production-migrations');
    job['runs-on'] = ['self-hosted', 'tuturuuu-protected'];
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

// tuturuuu-protected is the credentialed production deploy and migration
// executor, the only self-hosted runner. Each job that may target it is listed
// here; checks, tests and lint stay on hosted runners.
const routesProtected = (route) =>
  JSON.stringify(route ?? '').includes('tuturuuu-protected');

test('only the reviewed deploy and migration jobs target the protected runner', () => {
  const targeting = Object.entries(workflows).flatMap(([file, workflow]) =>
    Object.entries(workflow.jobs || {})
      .filter(([, job]) => routesProtected(job['runs-on']))
      .map(([id, job]) => [`${file}:${id}`, job.environment])
  );
  // The reviewed allowlist names exactly the jobs that target the runner, so
  // adding an entry needs the same review as routing a job there.
  assert.deepEqual(
    [...protectedProductionJobs.keys()].sort(),
    targeting.map(([key]) => key).sort()
  );
  assert.deepEqual(targeting.sort(), [
    ['release-bot-signoff.yaml:signoff', 'release-bot-signoff'],
    ['shared-secret-copy.yaml:copy-meet', 'meet-cloudflare-production'],
    ['shared-secret-copy.yaml:copy-repo-secret', 'web-secret-copy-production'],
    [
      'shared-secret-write.yaml:write',
      'shared-secret-${{ inputs.environment }}',
    ],
    ['supabase-family-key.yaml:manage', 'supabase-family-key'],
    [
      'supabase-production-migration-only.yaml:migrate',
      'supabase-production-migrations',
    ],
    ['supabase-service-key.yaml:manage', 'supabase-family-key'],
    [
      'workspace-review-plan-grant-production.yaml:grant',
      'supabase-production-migrations',
    ],
    [
      'worlds-labs-readonly-inventory.yaml:readonly-inventory',
      'worlds-labs-readonly-production',
    ],
  ]);
});

test('check, test and lint jobs are refused on the protected runner', async () => {
  const protectedIf = workflows['supabase-family-key.yaml'].jobs.manage.if;
  for (const file of [
    'type-check.yaml',
    'turbo-unit-tests.yaml',
    'oxc-check.yaml',
    'security-checks.yaml',
    'main-fast-checks.yaml',
  ]) {
    const workflow = structuredClone(workflows[file]);
    const ids = Object.keys(workflow.jobs).filter((id) =>
      Object.hasOwn(workflow.jobs[id], 'runs-on')
    );
    assert.ok(ids.length > 0, file);
    // A dispatch-only trigger, like the reviewed jobs, so only the allowlist
    // can refuse the route.
    workflow.on = { workflow_dispatch: null };
    for (const id of ids) {
      // Even a reviewed protected job's exact condition does not admit it.
      workflow.jobs[id] = {
        ...workflow.jobs[id],
        if: protectedIf,
        'runs-on': ['self-hosted', 'tuturuuu-protected'],
      };
    }
    assert.deepEqual(
      await lintSelfHostedWorkflows({ [file]: workflow }),
      ids.map(
        (id) => `${file}:${id}: runs-on must select a GitHub-hosted runner`
      ),
      file
    );
  }
});
