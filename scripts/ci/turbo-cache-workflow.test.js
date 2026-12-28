const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { test } = require('node:test');
const { readWorkflow } = require('./workflow-yaml-test-helper');

const name = 'turbo-cache-cloudflare.yaml';
const runtime =
  'node --test apps/turbo-cache/scripts/verify-worker-runtime.mjs';

test('cache changes and runtime harness changes select automatic Worker qualification', () => {
  const workflow = readWorkflow(name);
  for (const event of ['pull_request', 'push']) {
    for (const file of [
      'apps/turbo-cache/src/worker.ts',
      'scripts/ci/cf-vite-worker.mjs',
      'scripts/ci/cf-worker-parity.mjs',
      'scripts/ci/turbo-cache-workflow.test.js',
      'scripts/ci/run-with-backoff.sh',
      `.github/workflows/${name}`,
      'tuturuuu.ci.ts',
      ...(event === 'push' ? ['bun.lock', 'package.json'] : []),
    ]) {
      assert.ok(
        workflow.on[event].paths.some((pattern) =>
          path.matchesGlob(file, pattern)
        ),
        `${event}: ${file}`
      );
    }
  }
  assert.deepEqual(workflow.on.push.branches, ['main']);
  assert.equal(workflow.jobs['check-ci'].with.workflow_name, name);
  const decision = JSON.parse(
    execFileSync(
      'bun',
      [
        '-e',
        `import { getWorkflowDecision } from './tuturuuu.ts'; console.log(JSON.stringify(getWorkflowDecision({ workflowName: '${name}', changedFiles: ['apps/turbo-cache/src/worker.ts'], eventName: 'pull_request' })));`,
      ],
      { encoding: 'utf8' }
    )
  );
  assert.equal(decision.shouldRun, true);
});

test('exact PR head is built without cache and accepted in workerd before artifact upload', () => {
  const workflow = readWorkflow(name);
  const job = workflow.jobs['build-acceptance'];
  assert.deepEqual(job.needs, ['check-ci', 'affected-gate']);
  assert.match(job.if, /needs\.affected-gate\.outputs\.run == 'true'/u);
  assert.match(job.if, /needs\.check-ci\.outputs\.should_run == 'true'/u);
  const steps = job.steps;
  const checkout = steps.find((step) =>
    step.uses?.startsWith('actions/checkout@')
  );
  assert.equal(
    checkout.with.ref,
    '${{ github.event.pull_request.head.sha || github.sha }}'
  );
  assert.equal(checkout.with['persist-credentials'], false);
  const index = (run) => steps.findIndex((step) => step.run === run);
  const build = index('bun run build');
  assert.ok(
    build >
      index('bash scripts/ci/run-with-backoff.sh bun install --frozen-lockfile')
  );
  assert.equal(steps[build]['working-directory'], 'apps/turbo-cache');
  for (const run of [
    'bun run type-check',
    'bun run lint',
    'bun run format:check',
    'bun run test --maxWorkers=2',
  ]) {
    assert.ok(index(run) > 0 && index(run) < build, run);
  }
  const source = steps.findIndex(
    (step) => step.run === runtime && !step.env?.TURBO_CACHE_TEST_BUILD_OUTPUT
  );
  const emitted = steps.findIndex(
    (step) =>
      step.run === runtime && step.env?.TURBO_CACHE_TEST_BUILD_OUTPUT === '1'
  );
  const upload = steps.findIndex((step) =>
    step.uses?.startsWith('actions/upload-artifact@')
  );
  assert.ok(source > 0 && source < build);
  assert.ok(emitted > build && upload > emitted);
  assert.equal(steps[upload].with['if-no-files-found'], 'error');
  assert.equal(
    steps[upload].with.name,
    'turbo-cache-worker-${{ github.event.pull_request.head.sha || github.sha }}'
  );
});

test('only explicit main dispatch can replace the accepted off build', () => {
  const workflow = readWorkflow(name);
  const choice = workflow.on.workflow_dispatch.inputs.cache_mode;
  assert.equal(choice.type, 'choice');
  assert.equal(choice.required, true);
  assert.equal(choice.default, 'off');
  assert.deepEqual(choice.options, ['off', 'read-write']);
  const job = workflow.jobs['build-acceptance'];
  const steps = job.steps;
  const validate = steps.find((step) => step.env?.REQUESTED_MODE);
  assert.equal(validate.if, "github.event_name == 'workflow_dispatch'");
  assert.equal(validate.env.REQUESTED_MODE, '${{ inputs.cache_mode }}');
  assert.match(
    validate.run,
    /read-write\) test "\$GITHUB_REF" = refs\/heads\/main/u
  );
  assert.match(validate.run, /\*\) exit 1/u);

  const builds = steps.filter((step) => step.run === 'bun run build');
  const checks = steps.filter((step) => step.run === runtime);
  assert.equal(builds.length, 2);
  assert.equal(checks.length, 3);
  const [off, candidate] = builds;
  const [source, emitted, acceptance] = checks;
  for (const step of [source, off, emitted]) {
    assert.equal(step.if, undefined);
    assert.equal(step.env?.TURBO_CACHE_EXPECTED_MODE, undefined);
  }
  assert.equal(source.env?.TURBO_CACHE_TEST_BUILD_OUTPUT, undefined);
  assert.equal(emitted.env.TURBO_CACHE_TEST_BUILD_OUTPUT, '1');
  const guard =
    "github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main' && inputs.cache_mode == 'read-write'";
  const isolate = steps.find(
    (step) =>
      step.run ===
      'mv apps/turbo-cache/.cloudflare/output "$RUNNER_TEMP/turbo-cache-off"'
  );
  assert.equal(isolate.if, guard);
  assert.equal(candidate.if, guard);
  assert.equal(acceptance.if, guard);
  assert.equal(candidate['working-directory'], 'apps/turbo-cache');
  assert.deepEqual(candidate.env, { TURBO_CACHE_BUILD_MODE: 'read-write' });
  assert.deepEqual(acceptance.env, {
    TURBO_CACHE_TEST_BUILD_OUTPUT: '1',
    TURBO_CACHE_EXPECTED_MODE: 'read-write',
  });
  for (const scope of [workflow, job, ...steps]) {
    if (scope !== candidate)
      assert.equal(scope.env?.TURBO_CACHE_BUILD_MODE, undefined);
    if (scope !== acceptance)
      assert.equal(scope.env?.TURBO_CACHE_EXPECTED_MODE, undefined);
  }

  const stage = steps.find((step) =>
    step.run?.includes('cf-build-output-tree')
  );
  assert.equal(
    stage.env.SOURCE_SHA,
    '${{ github.event.pull_request.head.sha || github.sha }}'
  );
  assert.deepEqual(stage.run.trim().split('\n'), [
    'node scripts/ci/cf-build-output-tree.mjs seal apps/turbo-cache "$SOURCE_SHA"',
    'node scripts/ci/cf-build-output-tree.mjs verify apps/turbo-cache "$SOURCE_SHA"',
    'cp -R apps/turbo-cache/.cloudflare/output "$RUNNER_TEMP/turbo-cache-build-output"',
  ]);
  const upload = steps.find((step) =>
    step.uses?.startsWith('actions/upload-artifact@')
  );
  assert.ok(steps.indexOf(validate) < steps.indexOf(source));
  assert.deepEqual(steps.slice(steps.indexOf(source)), [
    source,
    off,
    emitted,
    isolate,
    candidate,
    acceptance,
    stage,
    upload,
  ]);
  for (const step of steps) assert.ok(!step['continue-on-error']);
});

test('qualification has read-only credentials and no publication path', () => {
  const workflow = readWorkflow(name);
  assert.deepEqual(workflow.permissions, {
    contents: 'read',
    deployments: 'read',
  });
  assert.deepEqual(workflow.jobs['build-acceptance'].permissions, {
    contents: 'read',
  });
  assert.deepEqual(Object.keys(workflow.jobs).sort(), [
    'affected-gate',
    'build-acceptance',
    'check-ci',
  ]);
  assert.equal(Object.hasOwn(workflow.on, 'pull_request_target'), false);
  const serialized = JSON.stringify(workflow);
  assert.doesNotMatch(serialized, /secrets\.|cf deploy|wrangler deploy/);
  for (const step of workflow.jobs['build-acceptance'].steps) {
    if (step.uses && !step.uses.startsWith('./'))
      assert.match(step.uses, /@[a-f0-9]{40}$/);
  }
});
