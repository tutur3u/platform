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

for (const [file, label, reason] of [
  ['type-check.yaml', 'Types', 'no TypeScript workspace is affected'],
  ['turbo-unit-tests.yaml', 'Test', 'documentation-only diff'],
]) {
  test(file + ' requires successful planned work or an explicit skip', () => {
    const workflow = readWorkflow(file, { raw: true });
    const job = workflow.jobs['queue-verdict'];
    const triggers = workflow.on.pull_request.types;
    assert.deepEqual(
      ['opened', 'labeled'].filter((event) => triggers.includes(event)),
      ['labeled']
    );
    assert.ok(triggers.includes('synchronize'));
    assert.ok(triggers.includes('reopened'));
    assert.match(job.if, /always\(\)/u);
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
    const github = {
      event_name: 'pull_request',
      event: {
        action: 'synchronize',
        pull_request: { draft: false, labels: [] },
      },
    };
    assert.equal(evaluateExpression(workflow.jobs.plan.if, { github }), false);
    assert.equal(evaluateExpression(job.if, { github }), true);
    const unadmitted = structuredClone(needs);
    unadmitted.plan.result = 'skipped';
    assert.equal(
      evaluateExpression(job.steps[0].env.PASSED, { needs: unadmitted }),
      false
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
    // A successful replacement cannot change a cancelled attempt's own
    // verdict. A pre-existing duplicate needs an explicit rerun.
    const cancelled = structuredClone(needs);
    cancelled.plan.result = 'cancelled';
    const cancelledPassed = () =>
      evaluateExpression(job.steps[0].env.PASSED, { needs: cancelled });
    assert.equal(cancelledPassed(), false);
    assert.deepEqual([cancelledPassed(), passed()], [false, true]);
    plan.decision = '';
    assert.equal(passed(), false);
    plan.decision = 'true';
    if (types) inner.outputs.compile = 'skipped';
    else {
      needs.changes.outputs.code = 'false';
      inner.result = 'skipped';
    }
    assert.equal(passed(), false);
    Object.assign(plan, { run: 'false', decision: 'false', reason });
    assert.equal(passed(), true);
    plan.uncertain = 'true';
    assert.equal(passed(), false);
    plan.uncertain = 'false';
    plan.reason = '';
    assert.equal(passed(), false);
  });
}
