const assert = require('node:assert/strict');
const test = require('node:test');

const { readWorkflow } = require('./workflow-yaml-test-helper');
const { DEFAULT_MATRIX } = require('./e2e-result-plan');
const { UNADMITTED_GROUP_SUFFIX } = require('./pr-label-gate');

test('translation checks run once per PR update and still cover both protected branches and forks', () => {
  const workflow = readWorkflow('i18n-check.yaml');
  // Protected branch pushes reach this workflow only through the consolidated
  // Main Fast Checks caller, which still covers both protected branches.
  assert.equal(Object.hasOwn(workflow.on, 'push'), false);
  const mainFast = readWorkflow('main-fast-checks.yaml');
  assert.deepEqual(mainFast.on.push.branches, ['main', 'production']);
  assert.equal(
    mainFast.jobs.i18n.uses,
    './.github/workflows/i18n-validation.yaml'
  );
  assert.ok(mainFast.jobs.gate.needs.includes('i18n'));
  // PR updates reach this workflow only through the consolidated Cheap PR
  // Checks caller, so a PR update never starts a second translation run.
  assert.ok(Object.hasOwn(workflow.on, 'workflow_call'));
  assert.equal(Object.hasOwn(workflow.on, 'pull_request'), false);
  const caller = readWorkflow('pr-checks.yaml');
  assert.ok(caller.on.pull_request, 'Cheap PR Checks must run on pull_request');
  assert.equal(caller.jobs.i18n.uses, './.github/workflows/i18n-check.yaml');
  // pull_request (not a head-repository filter) keeps fork PRs covered.
  assert.doesNotMatch(caller.jobs.i18n.if, /head\.repo|fork/u);
  assert.ok(Object.hasOwn(workflow.on, 'workflow_dispatch'));
  // PR runs coalesce; protected pushes and manual attempts retain exact evidence.
  assert.equal(
    workflow.concurrency.group,
    'i18n-check-' +
      "${{ github.workflow }}-${{ github.event_name }}-${{ github.event.pull_request.number || github.ref }}-${{ (github.run_attempt > 1 || (github.event_name != 'pull_request' && github.event_name != 'pull_request_target' && (github.event_name != 'push' || github.ref == 'refs/heads/main' || github.ref == 'refs/heads/production' || startsWith(github.ref, 'refs/heads/release-please--branches--')))) && format('{0}-{1}-{2}', github.sha, github.run_id, github.run_attempt) || 'latest' }}" +
      UNADMITTED_GROUP_SUFFIX
  );
  assert.equal(
    workflow.jobs.validation.uses,
    './.github/workflows/i18n-validation.yaml'
  );
  const validation = readWorkflow('i18n-validation.yaml');
  assert.equal(validation.jobs.comment, undefined);
  assert.equal(
    validation.jobs['check-ci'].with.workflow_name,
    'i18n-check.yaml'
  );
  assert.deepEqual(validation.jobs.validate.permissions, { contents: 'read' });
  const checks = {
    'sort-check': 'i18n-sort.js',
    'i18n-check': 'bun i18n:check',
    'parity-check': 'i18n-key-parity.js',
    'namespace-check': 'i18n-namespace-check.js',
  };
  for (const [id, command] of Object.entries(checks)) {
    const step = validation.jobs.validate.steps.find((step) => step.id === id);
    assert.ok(step.run.includes(command), id);
    assert.match(step.if, /!cancelled\(\)/u, id);
    assert.equal(step['continue-on-error'], undefined, id);
  }
  for (const value of Object.values(workflow.jobs.comment.steps[0].env)) {
    const [, output] = /needs\.validation\.outputs\.([a-z_]+)/u.exec(value);
    assert.ok(validation.on.workflow_call.outputs[output], output);
  }
});

test('E2E reuses shared exact Supabase images without changing its paused cohorts', () => {
  const workflow = readWorkflow('e2e-tests.yaml');
  const job = workflow.jobs.e2e;
  assert.equal(
    job.strategy.matrix,
    '${{ fromJSON(needs.relevance.outputs.matrix) }}',
    'E2E must allocate the dynamic, uncached cohorts from the planner'
  );
  const cache = job.steps.find(
    (step) => step.name === 'Restore shared Supabase images'
  );
  assert.equal(cache.uses, './.github/actions/cache-supabase-images');
  assert.deepEqual(cache.with, {
    profile: 'full',
    save: `\${{ matrix.mode == 'shard' && matrix.shard == 1 }}`,
  });
  assert.equal(cache.if, "env.E2E_SUPABASE_IMAGE_TRANSPORT == 'cache'");
  assert.equal(workflow.env.SUPABASE_INTERNAL_IMAGE_REGISTRY, 'public.ecr.aws');
  assert.equal(
    job.steps.some((step) => step.id === 'prepare-supabase-docker-cache'),
    false
  );
  const save = Function(
    'matrix',
    `return ${cache.with.save.replace(/^\$\{\{\s*|\s*\}\}$/g, '')}`
  );
  const eligible = DEFAULT_MATRIX.filter((entry) => save(entry));
  const inventory = workflow.jobs['inventory-storefront-cache-e2e'].steps.find(
    (step) => step.name === 'Restore shared Supabase images'
  );
  assert.equal(inventory.with.save, 'false');
  assert.equal(eligible.length, 1);
  assert.equal(eligible[0].id, 1);
  assert.equal(DEFAULT_MATRIX.length, 10, 'Do not remove test cohorts');
  assert.equal(job.strategy['fail-fast'], false);
});

test('failed invitation cohorts retain distinct diagnostic artifacts', () => {
  const job = readWorkflow('e2e-tests.yaml').jobs.e2e;
  const upload = job.steps.find(
    (step) => step.name === 'Upload E2E failure artifact'
  );
  assert.equal(upload.with.name, 'e2e-failure-${{ matrix.id }}');
  const names = DEFAULT_MATRIX.map((entry) => `e2e-failure-${entry.id}`);
  assert.equal(new Set(names).size, names.length);
});

test('superseded PR runs cancel, production release evidence does not', () => {
  for (const name of ['i18n-check.yaml', 'e2e-tests.yaml']) {
    const concurrency = readWorkflow(name).concurrency;
    const policy = concurrency['cancel-in-progress'];
    // Protected branch pushes keep active and pending runs.
    const mainExemption = "github.ref != 'refs/heads/main' && ";
    assert.equal(
      policy,
      "${{ !(github.run_attempt > 1) && (github.event_name == 'pull_request' || github.event_name == 'pull_request_target' || (github.event_name == 'push' && " +
        mainExemption +
        "github.ref != 'refs/heads/production' && !startsWith(github.ref, 'refs/heads/release-please--branches--'))) }}"
    );
    assert.equal(
      concurrency.group,
      name === 'e2e-tests.yaml'
        ? "${{ (github.event_name == 'push' && github.ref == 'refs/heads/main' && github.run_attempt == 1) && 'main-ci-e2e-tests' || format('{0}-{1}-{2}-{3}', github.workflow, github.event_name, github.event.pull_request.number || github.ref, (github.run_attempt > 1 || (github.event_name != 'pull_request' && github.event_name != 'pull_request_target' && (github.event_name != 'push' || github.ref == 'refs/heads/main' || github.ref == 'refs/heads/production' || startsWith(github.ref, 'refs/heads/release-please--branches--')))) && format('{0}-{1}-{2}', github.sha, github.run_id, github.run_attempt) || 'latest') }}"
        : // Reusable callees carry a workflow prefix so their groups cannot collide
          // with the caller's group.
          'i18n-check-' +
            "${{ github.workflow }}-${{ github.event_name }}-${{ github.event.pull_request.number || github.ref }}-${{ (github.run_attempt > 1 || (github.event_name != 'pull_request' && github.event_name != 'pull_request_target' && (github.event_name != 'push' || github.ref == 'refs/heads/main' || github.ref == 'refs/heads/production' || startsWith(github.ref, 'refs/heads/release-please--branches--')))) && format('{0}-{1}-{2}', github.sha, github.run_id, github.run_attempt) || 'latest' }}" +
            UNADMITTED_GROUP_SUFFIX
    );
  }
});
