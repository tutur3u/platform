const assert = require('node:assert/strict');
const test = require('node:test');
const { evaluateExpression } = require('./github-expression-test-helper');
const { readWorkflow } = require('./workflow-yaml-test-helper');

for (const file of ['turbo-unit-tests.yaml', 'type-check.yaml']) {
  const workflow = readWorkflow(file, { raw: true });
  test(`${file}: drafts cannot allocate any validation job`, () => {
    assert.ok(workflow.on.pull_request.types.includes('ready_for_review'));
    assert.ok(workflow.on.pull_request.types.includes('converted_to_draft'));
    for (const [id, job] of Object.entries(workflow.jobs)) {
      assert.match(job.if, /github\.event\.pull_request\.draft == false/, id);
      assert.equal(
        evaluateExpression(job.if, {
          github: {
            event_name: 'pull_request',
            event: {
              pull_request: {
                draft: true,
                labels: [{ name: 'ready-for-ci' }],
              },
            },
          },
        }),
        false,
        id
      );
    }
  });
  test(`${file}: readiness retains label admission and protected pushes`, () => {
    const job =
      workflow.jobs[file === 'type-check.yaml' ? 'type-check-pr' : 'changes'];
    const scope = (draft, labels) => ({
      github: {
        event_name: 'pull_request',
        event: {
          pull_request: { draft, labels: labels.map((name) => ({ name })) },
        },
      },
    });
    assert.equal(
      evaluateExpression(job.if, scope(false, ['ready-for-ci'])),
      true
    );
    assert.equal(evaluateExpression(job.if, scope(false, [])), false);
    const pushJob =
      workflow.jobs[file === 'type-check.yaml' ? 'type-check' : 'changes'];
    assert.equal(
      evaluateExpression(pushJob.if, {
        github: { event_name: 'push', event: {} },
      }),
      true
    );
    assert.deepEqual(workflow.on.push.branches, [
      'main',
      'release-please--branches--**',
    ]);
    assert.equal(workflow.on.pull_request_target, undefined);
  });
}

test('privileged App admission and required security classification remain available', () => {
  const app = readWorkflow('auto-ready-for-ci.yaml', { raw: true });
  assert.ok(app.on.pull_request_target.types.includes('ready_for_review'));
  assert.match(
    app.jobs.label.if,
    /head.repo.id == github.event.pull_request.base.repo.id/
  );
  assert.match(app.jobs.label.if, /head.repo.full_name == github.repository/);
  assert.ok(
    app.jobs.label.steps.some((step) =>
      step.uses?.startsWith('actions/create-github-app-token@')
    )
  );
  assert.ok(
    !app.jobs.label.steps.some((step) =>
      step.uses?.startsWith('actions/checkout@')
    )
  );
  const classifier = readWorkflow('security-review-classifier.yaml', {
    raw: true,
  });
  assert.equal(classifier.jobs.classify.if, undefined);
  assert.ok(classifier.on.pull_request_target.types.includes('synchronize'));
  const checkout = classifier.jobs.classify.steps.find((step) =>
    step.uses?.startsWith('actions/checkout@')
  );
  assert.equal(
    checkout.with.ref,
    '${{ github.event.repository.default_branch }}'
  );
});

for (const [file, label, reason] of [
  ['type-check.yaml', 'Types', 'no TypeScript workspace is affected'],
  ['turbo-unit-tests.yaml', 'Test', 'documentation-only diff'],
]) {
  test(file + ' requires successful planned work or an explicit skip', () => {
    const workflow = readWorkflow(file, { raw: true });
    const job = workflow.jobs['queue-verdict'];
    assert.equal(job.name, 'Queue verdict: ' + label);
    for (const event_name of [
      'pull_request',
      'merge_group',
      'push',
      'workflow_dispatch',
    ]) {
      const github = {
        event_name,
        event: { pull_request: { draft: false, labels: [] } },
      };
      assert.equal(
        evaluateExpression(job.if, { github, cancelled: () => true }),
        ['pull_request', 'merge_group'].includes(event_name)
      );
    }
    const needs = Object.fromEntries(
      job.needs.map((id) => {
        assert.ok(workflow.jobs[id], id);
        return [id, { result: 'success', outputs: {} }];
      })
    );
    const plan = needs.plan.outputs;
    const types = label === 'Types';
    const inner = types ? needs['type-check-pr'] : needs['test-shards-pr'];
    const passed = () => evaluateExpression(job.steps[0].env.PASSED, { needs });
    Object.assign(plan, { decision: 'true', run: 'true', uncertain: 'false' });
    if (types) inner.outputs.compile = 'success';
    else needs.changes.outputs.code = 'true';
    assert.equal(passed(), true);
    for (const [id, dependency] of Object.entries(needs)) {
      for (const result of ['skipped', 'cancelled', 'failure', '']) {
        dependency.result = result;
        assert.equal(passed(), false, id + ' ' + result);
      }
      dependency.result = 'success';
    }
    plan.decision = '';
    assert.equal(passed(), false);
    plan.decision = 'true';
    if (types) inner.outputs.compile = 'skipped';
    else {
      needs.changes.outputs.code = 'false';
      inner.result = 'skipped';
    }
    assert.equal(passed(), false);
    if (types) {
      const output = workflow.jobs['type-check-pr'].outputs.release_only;
      const github = {
        event_name: 'merge_group',
        event: { merge_group: { base_sha: 'a'.repeat(40) } },
      };
      const steps = {
        check_config: { outputs: { should_run: 'true' } },
        release_relevance: {
          outcome: 'success',
          outputs: { run_checks: 'false' },
        },
      };
      const releaseOnly = () =>
        String(evaluateExpression(output, { github, steps }));
      inner.outputs.release_only = releaseOnly();
      assert.equal(passed(), true);
      inner.outputs.compile = 'failure';
      assert.equal(passed(), false);
      inner.outputs.compile = 'skipped';
      for (const [target, key, value] of [
        [github, 'event_name', 'pull_request'],
        [github.event.merge_group, 'base_sha', ''],
        [steps.check_config.outputs, 'should_run', 'false'],
        [steps.release_relevance, 'outcome', undefined],
        [steps.release_relevance, 'outcome', 'cancelled'],
        [steps.release_relevance, 'outcome', 'skipped'],
        [steps.release_relevance, 'outcome', 'failure'],
        [steps.release_relevance.outputs, 'run_checks', 'true'],
        [steps.release_relevance.outputs, 'run_checks', ''],
      ]) {
        const previous = target[key];
        target[key] = value;
        inner.outputs.release_only = releaseOnly();
        assert.equal(passed(), false, key);
        target[key] = previous;
      }
    }
    Object.assign(plan, { run: 'false', decision: 'false', reason });
    assert.equal(passed(), true);
    plan.uncertain = 'true';
    assert.equal(passed(), false);
    plan.uncertain = 'false';
    plan.reason = '';
    assert.equal(passed(), false);
  });
}
