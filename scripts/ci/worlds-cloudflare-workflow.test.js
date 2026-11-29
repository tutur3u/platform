const assert = require('node:assert/strict');
const { test } = require('node:test');
const { evaluateExpression } = require('./github-expression-test-helper');
const { readWorkflow } = require('./workflow-yaml-test-helper');
const { identity } = require('./fixtures/cf-worker-parity/worlds.json');

const filename = 'worlds-cloudflare.yaml';
const workflow = readWorkflow(filename, { raw: true });
const { validate, deploy } = workflow.jobs;

test('Worlds validates affected pull requests and main pushes', () => {
  assert.deepEqual(Object.keys(workflow.on).sort(), [
    'pull_request',
    'push',
    'workflow_call',
    'workflow_dispatch',
  ]);
  assert.deepEqual(workflow.on.push.branches, ['main']);
  assert.deepEqual(workflow.on.push.paths, workflow.on.pull_request.paths);
  assert.ok(workflow.on.push.paths.includes('apps/worlds/**'));
  assert.equal(
    workflow.on.workflow_dispatch.inputs.expected_sha.type,
    'string'
  );
  const gate = workflow.jobs['affected-gate'];
  assert.equal(gate.steps.find((step) => step.id === 'app').with.app, 'worlds');
  assert.match(gate.if, /ready-for-ci/);
  assert.equal(workflow.jobs['check-ci'].with.workflow_name, filename);
  assert.deepEqual(validate.needs, ['check-ci', 'affected-gate']);
  assert.match(validate.if, /needs\.check-ci\.outputs\.should_run == 'true'/);

  const reference = readWorkflow('deploy-coordinator-cloudflare.yaml', {
    raw: true,
  });
  assert.deepEqual(workflow.permissions, reference.permissions);
  assert.deepEqual(workflow.concurrency, {
    ...reference.concurrency,
    group: reference.concurrency.group.replace(
      'deploy-coordinator-cloudflare',
      'worlds-cloudflare'
    ),
  });
  for (const job of Object.values(workflow.jobs)) {
    for (const step of job.steps ?? []) {
      if (step.uses && !step.uses.startsWith('./')) {
        assert.match(step.uses, /@[a-f0-9]{40}$/);
      }
      if (step.uses?.startsWith('actions/checkout@')) {
        assert.equal(step.with['persist-credentials'], false);
      }
    }
  }
});

test('Worlds qualifies the exact prebuilt Worker without production credentials', () => {
  const commands = validate.steps.flatMap((step) =>
    (step.run ?? step.with?.command ?? '').trim().split('\n')
  );
  assert.ok(commands.includes('bun run test --maxWorkers=2'));
  assert.ok(commands.includes('bun run type-check'));
  assert.ok(commands.includes('bun run build'));
  assert.ok(
    commands.some((run) => run.includes('cf-worker-parity/worlds.json'))
  );
  assert.ok(
    commands.includes(
      'bun x --no-install cf deploy --prebuilt --mode production --dry-run --no-provision'
    )
  );
  assert.doesNotMatch(JSON.stringify(validate), /secrets\./);
  assert.deepEqual(identity.durableObjectClasses, {
    LabsRoom: 'sqlite',
    WorldRoom: 'sqlite',
  });
  assert.equal(identity.workersDev, false);
  assert.equal(identity.previewUrls, false);
  assert.deepEqual(identity.routes, []);
  assert.deepEqual(identity.crons, []);
  assert.equal(identity.vars.WORLDS_CONSOLIDATION_ENABLED, 'false');
  assert.equal(identity.vars.WORLDS_LABS_CRON_ENABLED, 'false');
});

test('Worlds publishes only after production ref, source policy and coordinator admission', () => {
  assert.equal(deploy.needs, 'validate');
  assert.equal(deploy.environment, 'worlds-production');
  assert.deepEqual(deploy.permissions, {
    contents: 'read',
    deployments: 'write',
    'id-token': 'write',
  });
  assert.deepEqual(deploy.concurrency, {
    group: 'worlds-cloudflare-production-deploy',
    'cancel-in-progress': false,
    queue: 'max',
  });
  assert.match(deploy.if, /needs\.validate\.result == 'success'/);
  assert.match(deploy.if, /needs\.validate\.outputs\.publish == 'true'/);
  assert.match(deploy.if, /github\.ref == 'refs\/heads\/production'/);
  assert.match(deploy.if, /inputs\.expected_sha == github\.sha/);
  assert.match(deploy.if, /vercel-production\.yaml@refs\/heads\/production/);
  const production = 'refs/heads/production';
  const sha = 'a'.repeat(40);
  const repository = 'tutur3u/platform';
  const workflowRef = (file) =>
    `${repository}/.github/workflows/${file}@${production}`;
  const planner = workflowRef('vercel-production.yaml');
  const manual = workflowRef(filename);
  const admitted = { result: 'success', outputs: { publish: 'true' } };
  const canPublish = (github, expectedSha, validation = admitted) =>
    evaluateExpression(deploy.if, {
      github: { repository, ref: production, sha, ...github },
      inputs: { expected_sha: expectedSha },
      needs: { validate: validation },
    });
  const plannerPush = { event_name: 'push', workflow_ref: planner };
  const dispatch = { event_name: 'workflow_dispatch', workflow_ref: manual };
  assert.equal(canPublish(plannerPush), true);
  assert.equal(
    canPublish({ ...plannerPush, event_name: 'workflow_dispatch' }),
    true
  );
  assert.equal(canPublish(dispatch, sha), true);
  assert.equal(canPublish(dispatch), false);
  assert.equal(canPublish(dispatch, 'b'.repeat(40)), false);
  assert.equal(canPublish({ ...plannerPush, ref: 'refs/heads/main' }), false);
  assert.equal(
    canPublish({ ...plannerPush, event_name: 'pull_request' }),
    false
  );
  assert.equal(
    canPublish({ ...plannerPush, workflow_ref: workflowRef('other.yaml') }),
    false
  );
  assert.equal(
    canPublish(plannerPush, undefined, { result: 'failure' }),
    false
  );
  assert.equal(
    canPublish(plannerPush, undefined, { ...admitted, outputs: {} }),
    false
  );

  const steps = deploy.steps;
  const publish = steps.findIndex((step) =>
    step.run?.includes('cf deploy --prebuilt')
  );
  assert.ok(publish > 0);
  const phases = steps
    .filter((step) => step.uses === './.github/actions/deploy-coordinator')
    .map((step) => step.with.phase);
  assert.deepEqual(phases, ['begin', 'check', 'finish']);
  assert.equal(steps[publish - 1].with.phase, 'check');
  assert.equal(
    steps[publish].if,
    "steps.coordinator.outputs.publish == 'true'"
  );
  assert.ok(
    steps
      .slice(0, publish)
      .some((step) => step.run?.includes('test "$GITHUB_SHA" = "$live_sha"'))
  );
  for (const name of identity.secrets) {
    assert.equal(steps[publish].env[name], '${{ secrets.' + name + ' }}');
  }
  assert.match(steps[publish].run, /--no-provision.*--message "\$GITHUB_SHA"/);
  assert.doesNotMatch(JSON.stringify(workflow), /\bwrang(?:ler)\b/i);
});
