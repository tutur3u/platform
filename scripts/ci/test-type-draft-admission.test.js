const assert = require('node:assert/strict');
const test = require('node:test');
const {
  evaluateExpression,
  renderTemplate,
} = require('./github-expression-test-helper');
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
      'land/**',
    ]);
    assert.equal(workflow.on.pull_request_target, undefined);
  });
}

// GitHub evaluates job.if before expanding a matrix. A skipped job displays
// the literal template. Only a running job can emit the required name.
function verdictName(job, label, scope) {
  const axis = label.toLowerCase();
  assert.deepEqual(job.strategy, { matrix: { [axis]: [label] } });
  assert.equal(job.name, 'Queue verdict: ${{ matrix.' + axis + ' }}');
  if (!evaluateExpression(job.if, scope)) return job.name;
  return renderTemplate(job.name, {
    ...scope,
    matrix: { [axis]: job.strategy.matrix[axis][0] },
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
    for (const [event_name, ref, action, draft, candidate] of [
      ['push', 'refs/heads/main', '', false, false],
      ['push', 'refs/heads/land/example', '', false, true],
      ['pull_request', '', 'synchronize', true, false],
      ['pull_request', '', 'converted_to_draft', true, false],
      ['pull_request', '', 'synchronize', false, true],
      ['pull_request', '', 'ready_for_review', false, true],
      ['merge_group', '', 'checks_requested', false, true],
      ['workflow_dispatch', 'refs/heads/main', '', false, false],
    ]) {
      const github = {
        event_name,
        ref,
        event: { action, pull_request: { draft, labels: [] } },
      };
      const required = 'Queue verdict: ' + label;
      const runs = evaluateExpression(job.if, {
        github,
        cancelled: () => true,
      });
      assert.equal(runs, candidate);
      const displayed = verdictName(job, label, { github });
      assert.equal(displayed === required, candidate);
      if (!candidate) {
        assert.doesNotMatch(displayed, /github\.|needs\.|[|&]/u);
        assert.ok(displayed.length < 40);
      }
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
    else {
      needs.changes.outputs.code = 'true';
      for (let i = 0; i < 6; i++) inner.outputs[`shard${i}`] = 'passed';
    }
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

for (const [file, label, trusted, untrusted] of [
  ['type-check.yaml', 'Types', 'type-check', 'type-check-pr'],
  ['turbo-unit-tests.yaml', 'Test', 'test-shards', 'test-shards-pr'],
]) {
  test(file + ' uses the secret-free queue checks for landing pushes', () => {
    const { jobs, on } = readWorkflow(file, { raw: true });
    assert.deepEqual(on.push.branches, [
      'main',
      'release-please--branches--**',
      'land/**',
    ]);
    assert.equal(on.push.paths, undefined);
    assert.equal(on.push['paths-ignore'], undefined);
    const ready = {
      result: 'success',
      outputs: { should_run: 'true', run_checks: 'true' },
    };
    const scope = {
      github: {
        event_name: 'push',
        ref: 'refs/heads/land/' + 'a'.repeat(40) + '-' + 'b'.repeat(40),
        repository: 'tutur3u/platform',
        run_attempt: 1,
        event: {},
      },
      needs: {
        changes: { outputs: { code: 'true' } },
        'check-ci': ready,
        'coverage-check-ci': ready,
      },
      secrets: { CODECOV_TOKEN: 'sentinel' },
    };
    const verdict = jobs['queue-verdict'];
    assert.equal(evaluateExpression(jobs.plan.if, scope), true);
    assert.equal(evaluateExpression(jobs[trusted].if, scope), false);
    assert.equal(evaluateExpression(jobs[untrusted].if, scope), true);
    assert.doesNotMatch(JSON.stringify(jobs[untrusted]), /secrets\./u);
    assert.equal(evaluateExpression(verdict.if, scope), true);
    assert.equal(verdictName(verdict, label, scope), 'Queue verdict: ' + label);
    for (const job of Object.values(jobs)) {
      if (job.uses) {
        assert.notEqual(job.secrets, 'inherit');
        for (const value of Object.values(job.secrets ?? {}))
          assert.equal(evaluateExpression(value, scope), '');
      } else if (JSON.stringify(job).includes('secrets.')) {
        assert.equal(evaluateExpression(job.if, scope), false, job.name);
      }
    }
    for (const ref of ['main', 'landed/x', 'release-please--branches--main']) {
      scope.github.ref = 'refs/heads/' + ref;
      assert.equal(evaluateExpression(verdict.if, scope), false);
      assert.equal(verdictName(verdict, label, scope), verdict.name);
      assert.equal(evaluateExpression(jobs[trusted].if, scope), true);
      assert.equal(evaluateExpression(jobs[untrusted].if, scope), false);
    }
  });
}

test('skipped unit shards have a literal name and one numeric matrix axis', () => {
  const { jobs } = readWorkflow('turbo-unit-tests.yaml', { raw: true });
  for (const id of ['test-shards', 'test-shards-pr']) {
    assert.equal(jobs[id].name, 'Unit test shard');
    assert.deepEqual(jobs[id].strategy.matrix, {
      shard: '${{ fromJSON(needs.changes.outputs.test_shards) }}',
    });
  }
});
