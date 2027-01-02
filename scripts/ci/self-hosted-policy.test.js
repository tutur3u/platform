const assert = require('node:assert/strict');
const test = require('node:test');
const {
  hostedSecretJobs,
  lintSelfHostedWorkflows,
  protectedProductionJobs,
} = require('./self-hosted-policy');
const { readAllWorkflows } = require('./workflow-yaml-test-helper');

const workflows = readAllWorkflows(undefined, { raw: true });

test('all workflow routes select hosted runners or match a reviewed production exception', async () => {
  assert.deepEqual(await lintSelfHostedWorkflows(workflows), []);
});

test('internal mobile release selects only the two fixed hosted runners', async () => {
  const file = 'mobile-internal.yaml';
  for (const id of ['compile', 'distribute']) {
    const workflow = structuredClone(workflows[file]);
    const job = workflow.jobs[id];
    job['runs-on'] = job['runs-on'].replace('xcode-27', 'self-hosted');
    assert.deepEqual(await lintSelfHostedWorkflows({ [file]: workflow }), [
      `${file}:${id}: runs-on must select a GitHub-hosted runner`,
    ]);
  }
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

test('migrated operator workflows require GitHub-hosted runners and reject self-hosted routes', async () => {
  for (const [file, jobIds] of [
    ['release-bot-signoff.yaml', ['signoff']],
    ['shared-secret-copy.yaml', ['copy-repo-secret', 'copy-meet']],
    ['supabase-production-migration-only.yaml', ['migrate']],
    ['workspace-review-plan-grant-production.yaml', ['grant']],
    ['worlds-labs-readonly-inventory.yaml', ['readonly-inventory']],
  ]) {
    const workflow = structuredClone(workflows[file]);
    for (const id of jobIds) {
      workflow.jobs[id]['runs-on'] = ['self-hosted', 'tuturuuu-protected'];
    }
    assert.deepEqual(
      await lintSelfHostedWorkflows({ [file]: workflow }),
      jobIds.map(
        (id) => `${file}:${id}: runs-on must select a GitHub-hosted runner`
      ),
      file
    );
  }
});

test('production migrations and version listing require hosted Ubuntu', async () => {
  const file = 'supabase-production.yaml';
  const workflow = structuredClone(workflows[file]);
  assert.equal(
    workflow.jobs.deploy.if,
    "github.repository == 'tutur3u/platform' && github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main' && github.ref_protected && github.run_attempt == 1 && inputs.list_only != true && inputs.unrecorded_version == '' && inputs.sync_ai_provider_login_passwords != true && inputs.expected_sha == github.sha && inputs.expected_pending_versions != '' && needs.evaluate-prerequisites.outputs.trusted_trigger == 'true' && needs.evaluate-prerequisites.outputs.should_deploy == 'true'"
  );
  assert.equal(
    workflow.jobs['list-versions'].if,
    "${{ github.repository == 'tutur3u/platform' && github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main' && inputs.list_only == true }}"
  );
  const expected = workflow.jobs['expected-state'];
  assert.equal(expected['runs-on'], 'ubuntu-latest');
  expected['runs-on'] = ['self-hosted', 'tuturuuu-protected'];
  for (const id of ['deploy', 'list-versions', 'record-unrecorded']) {
    const job = workflow.jobs[id];
    assert.equal(job['runs-on'], 'ubuntu-latest');
    assert.equal(job.environment, 'supabase-production-migrations');
    job['runs-on'] = ['self-hosted', 'tuturuuu-protected'];
  }
  assert.deepEqual(await lintSelfHostedWorkflows({ [file]: workflow }), [
    `${file}:deploy: runs-on must select a GitHub-hosted runner`,
    `${file}:list-versions: runs-on must select a GitHub-hosted runner`,
    `${file}:expected-state: runs-on must select a GitHub-hosted runner`,
    `${file}:record-unrecorded: runs-on must select a GitHub-hosted runner`,
  ]);
});

test('protected runner admission rejects all self-hosted routes', async () => {
  const file = 'shared-secret-copy.yaml';
  const id = 'copy-repo-secret';
  const { on, jobs } = workflows[file];
  const job = jobs[id];
  for (const route of [
    ['self-hosted', 'tuturuuu-protected'],
    ['self-hosted', 'another-runner'],
    ['self-hosted', 'tuturuuu-protected', 'macOS'],
    { group: 'tuturuuu-protected' },
  ]) {
    assert.deepEqual(
      await lintSelfHostedWorkflows({
        [file]: { on, jobs: { [id]: { ...job, 'runs-on': route } } },
      }),
      [`${file}:${id}: runs-on must select a GitHub-hosted runner`]
    );
  }
});

for (const [file, ids] of [
  ['lumen-release.yaml', ['build', 'sign']],
  ['desktop-nightly-release.yaml', ['build', 'sign', 'smoke']],
])
  test(`${file} chooses only from a fixed list of hosted Macs`, async () => {
    const { runner } = workflows[file].on.workflow_dispatch.inputs;
    assert.deepEqual(runner.options, ['macos-latest', 'macos-15']);
    assert.equal(runner.default, 'macos-latest');
    for (const id of ids)
      assert.equal(workflows[file].jobs[id]['runs-on'], '${{ inputs.runner }}');
    const fixedMacs =
      file === 'desktop-nightly-release.yaml'
        ? ['canary-build', 'canary-sign']
        : [];
    for (const id of fixedMacs)
      assert.equal(workflows[file].jobs[id]['runs-on'], 'macos-15');
    for (const [id, job] of Object.entries(workflows[file].jobs))
      if (!ids.includes(id) && !fixedMacs.includes(id))
        assert.equal(job['runs-on'], 'ubuntu-latest');
    for (const change of [
      (inputs) => inputs.runner.options.push('tuturuuu-protected'),
      (inputs) => inputs.runner.options.push('macos-14'),
      (inputs) => inputs.runner.options.pop(),
      (inputs) => {
        inputs.runner.type = 'string';
      },
      (inputs) => {
        delete inputs.runner;
      },
      (_, workflow) => {
        workflow.on.workflow_call = null;
      },
    ]) {
      const workflow = structuredClone(workflows[file]);
      change(workflow.on.workflow_dispatch.inputs, workflow);
      assert.deepEqual(
        await lintSelfHostedWorkflows({ [file]: workflow }),
        ids.map(
          (id) => `${file}:${id}: runs-on must select a GitHub-hosted runner`
        )
      );
    }
  });

// Each entry breaks one part of the contract of a job that generates or creates
// a production secret value.
const secretJobChanges = {
  'the protected runner': (_, job) => {
    job['runs-on'] = ['self-hosted', 'tuturuuu-protected'];
  },
  'a conditional route': (_, job) => {
    job['runs-on'] =
      `\${{ fromJSON(inputs.environment == 'production' && '["self-hosted","tuturuuu-protected"]' || '["ubuntu-24.04"]') }}`;
  },
  'an unpinned hosted image': (_, job) => {
    job['runs-on'] = 'ubuntu-latest';
  },
  'another trigger': (workflow) => {
    workflow.on.push = null;
  },
  'another ref': (_, job) => {
    job.if = job.if.replace('refs/heads/main', 'refs/heads/topic');
  },
  'a wider condition': (_, job) => {
    job.if += ' || true';
  },
  'no environment': (_, job) => {
    delete job.environment;
  },
  'another environment': (_, job) => {
    job.environment = 'preview';
  },
  'wider workflow permissions': (workflow) => {
    workflow.permissions['id-token'] = 'write';
  },
  'job permissions': (_, job) => {
    job.permissions = { contents: 'write' };
  },
  'a second job': (workflow) => {
    workflow.jobs.extra = { 'runs-on': 'ubuntu-24.04', steps: [] };
  },
};

test('the secret value jobs run only on a pinned hosted image behind their environment', async () => {
  assert.deepEqual(
    [...hostedSecretJobs],
    [
      [
        'shared-secret-write.yaml:write',
        'shared-secret-${{ inputs.environment }}',
      ],
      ['supabase-family-key.yaml:manage', 'supabase-family-key'],
      ['supabase-service-key.yaml:manage', 'supabase-family-key'],
    ]
  );
  for (const key of hostedSecretJobs.keys()) {
    const [file, id] = key.split(':');
    assert.ok(workflows[file].jobs[id], key);
    assert.ok(!protectedProductionJobs.has(key), key);
    for (const [label, change] of Object.entries(secretJobChanges)) {
      const workflow = structuredClone(workflows[file]);
      change(workflow, workflow.jobs[id]);
      const errors = await lintSelfHostedWorkflows({ [file]: workflow });
      assert.ok(
        errors.some((error) => error.startsWith(`${key}: `)),
        `${key}: ${label}`
      );
    }
    // A renamed job does not leave the contract.
    const renamed = structuredClone(workflows[file]);
    renamed.jobs = { renamed: renamed.jobs[id] };
    assert.ok(
      (await lintSelfHostedWorkflows({ [file]: renamed })).length > 0,
      key
    );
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
  assert.deepEqual(targeting, []);
});

test('check, test and lint jobs are refused on the protected runner', async () => {
  const protectedIf =
    workflows['supabase-production-migration-only.yaml'].jobs.migrate.if;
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

test('only the restricted Intel diagnostic admits the literal Intel label', async () => {
  const file = 'desktop-intel-diagnostic.yaml';
  const workflow = workflows[file];
  const job = workflow.jobs.intel;
  const label = 'macos-26-intel';
  assert.equal(job['runs-on'], label);
  assert.deepEqual(await lintSelfHostedWorkflows({ [file]: workflow }), []);
  for (const route of [
    [label],
    ['self-hosted', label],
    { group: label },
    '${{ inputs.runner }}',
    label + '-extra',
  ]) {
    const intel = { ...job, 'runs-on': route };
    assert.equal(
      (
        await lintSelfHostedWorkflows({
          [file]: { ...workflow, jobs: { intel } },
        })
      ).length,
      1
    );
  }
  for (const candidate of [
    { 'other.yaml': workflow },
    { [file]: { ...workflow, jobs: { other: job } } },
    { [file]: { ...workflow, on: { workflow_dispatch: {}, push: {} } } },
    {
      [file]: { ...workflow, jobs: { intel: { ...job, environment: 'prod' } } },
    },
  ]) {
    assert.equal((await lintSelfHostedWorkflows(candidate)).length, 1);
  }
});
