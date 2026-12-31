import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateExpression } from './github-expression-test-helper.js';
import { readAllWorkflows } from './workflow-yaml-test-helper.js';

const workflows = readAllWorkflows();

// Without the token a release tag is checked at the shared anonymous rate
// limit and refused at random.
test('every production job that registers from a release tag opts in', () => {
  const registering = [];
  for (const [file, workflow] of Object.entries(workflows))
    for (const [id, job] of Object.entries(workflow.jobs ?? {})) {
      const begin = (job.steps ?? []).find(
        (step) =>
          /actions\/deploy-coordinator(?:@|$)/u.test(step.uses ?? '') &&
          step.with?.phase === 'begin'
      );
      if (begin && String(job.if).includes("'refs/tags/release/'"))
        registering.push(`${file}#${id}`);
    }
  assert.deepEqual(registering.sort(), [
    'coordination-cloudflare.yaml#deploy',
    'cron-control-cloudflare.yaml#deploy',
    'devbox-control-cloudflare.yaml#deploy',
    'mastermind-cloudflare.yaml#deploy',
    'satellite-workers-production.yaml#publish',
    'serving-worker-publish.yaml#publish',
    'tasks-cloudflare.yaml#publish',
    'wave1-native-production.yaml#publish',
  ]);
});

test('a publishing job hands its deployment record to a job without secrets', () => {
  for (const app of [
    'coordination',
    'cron-control',
    'devbox-control',
    'mastermind',
    'tasks',
  ]) {
    const { jobs } = workflows[`${app}-cloudflare.yaml`];
    const id = app === 'tasks' ? 'publish' : 'deploy';
    const record = jobs['record-deployment'];
    assert.equal(record.needs, id, app);
    assert.deepEqual(record.permissions, {
      contents: 'read',
      deployments: 'write',
    });
    assert.equal(record.environment, undefined, app);
    assert.ok(!JSON.stringify(record).includes('secrets.'), app);
    assert.ok(
      record.steps.some((step) =>
        step.run?.endsWith('scripts/ci/record-deployment-marker.ts')
      ),
      app
    );
    assert.ok(
      !JSON.stringify(jobs[id]).includes('record-deployment-marker'),
      app
    );
    const verified = jobs[id].steps.findIndex((step) => step.id === 'verified');
    const finish = jobs[id].steps.findIndex(
      (step) => step.with?.phase === 'finish'
    );
    assert.ok(verified > 0 && verified < finish, app);
    for (const step of jobs[id].steps.slice(verified, finish))
      assert.ok(!JSON.stringify(step).includes('secrets.'), app);
    const runs = (result, value, extra = {}) =>
      evaluateExpression(record.if, {
        github: { event_name: 'workflow_dispatch', event: {} },
        needs: { [id]: { result, outputs: { verified: value } } },
        ...extra,
      });
    assert.equal(runs('success', 'true'), true, app);
    assert.equal(runs('success', ''), false, app);
    assert.equal(runs('failure', 'true'), false, app);
    assert.equal(runs('skipped', undefined), false, app);
  }
});
