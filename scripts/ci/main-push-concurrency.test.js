const assert = require('node:assert/strict');
const test = require('node:test');
const {
  evaluateExpression,
  renderTemplate,
} = require('./github-expression-test-helper');
const { readAllWorkflows } = require('./workflow-yaml-test-helper');
const {
  context,
  isMainLaneGate,
  mainBoundedQueue,
  pushesMain,
} = require('./protected-workflow-concurrency-helpers');

function pushesProduction(workflow) {
  const branches = workflow?.on?.push?.branches;
  if (!Array.isArray(branches)) return true;
  return branches.includes('production');
}

function assertMainIsolation(policy, name, checkProduction = true) {
  assert.ok(policy?.group, 'missing validation concurrency group');
  const github = { ...context('refs/heads/main'), workflow: name };
  const group = renderTemplate(policy.group, { github });
  for (const change of [{ sha: 'second' }, { run_id: 2 }, { run_attempt: 2 }]) {
    assert.notEqual(
      renderTemplate(policy.group, { github: { ...github, ...change } }),
      group,
      `main group must distinguish ${Object.keys(change)[0]}`
    );
  }
  const refs = checkProduction
    ? ['refs/heads/main', 'refs/heads/production']
    : ['refs/heads/main'];
  for (const ref of refs) {
    assert.equal(
      evaluateExpression(policy['cancel-in-progress'] ?? false, {
        github: { ...github, ref },
      }),
      false,
      `push to ${ref} must never cancel an active run`
    );
  }
}

const workflows = readAllWorkflows();

test('Desktop Canary runs on its schedule or by dispatch and preserves an active run', () => {
  const desktop = workflows['desktop-nightly-release.yaml'];
  assert.deepEqual(Object.keys(desktop.on).sort(), [
    'schedule',
    'workflow_dispatch',
  ]);
  assert.deepEqual(desktop.on.schedule, [{ cron: '17 */4 * * *' }]);
  assert.equal(pushesMain(desktop), false);
  assert.equal(desktop.concurrency['cancel-in-progress'], false);
});

for (const [file, workflow] of Object.entries(workflows)) {
  // Non-release-evidence workflows and CodeQL use per-workflow non-cancelling
  // main queues; main-supersession-workflows.test.js and codeql-workflow.test.js
  // prove their bounded groups and isolated evidence runs, and
  // release-gates-main-push.test.js proves the release gates, including
  // Test's main lanes.
  if (
    !pushesMain(workflow) ||
    mainBoundedQueue.includes(file) ||
    isMainLaneGate(file) ||
    file === 'codeql.yml'
  )
    continue;
  test(`${file} preserves main validation attempts`, () => {
    if (
      file === 'easy-parent-app-build.yaml' ||
      file === 'release-sdk-dev.yaml' ||
      /^release-[a-z-]+-package\.yaml$/u.test(file)
    ) {
      // Publication holds the same FIFO lock from preparation through publish.
      assert.equal(workflow.concurrency.queue, 'max');
      assert.equal(workflow.concurrency['cancel-in-progress'], false);
      return;
    }
    const policies =
      file === 'oxc-check.yaml'
        ? [
            workflow.concurrency,
            ...['check-ci', 'duplicate-validation', 'format', 'lint'].map(
              (job) => workflow.jobs[job].concurrency
            ),
          ]
        : [workflow.concurrency];
    for (const policy of policies)
      assertMainIsolation(policy, workflow.name, pushesProduction(workflow));
  });
}

test('a synthetic latest group loses pending main runs even with cancellation off', () => {
  const workflow = {
    name: 'Synthetic validation',
    on: { push: { branches: ['main'] } },
    concurrency: {
      group: 'synthetic-${{ github.ref }}-latest',
      'cancel-in-progress': false,
    },
  };
  assert.ok(pushesMain(workflow));
  assert.throws(
    () => assertMainIsolation(workflow.concurrency, workflow.name),
    /main group must distinguish sha/
  );
});
