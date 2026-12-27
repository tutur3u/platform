const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdtempSync, readFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { evaluateExpression } = require('./github-expression-test-helper');
const { readWorkflow } = require('./workflow-yaml-test-helper');
const { identity } = require('./fixtures/cf-worker-parity/worlds.json');

const CUSTODY = 'TUTURUUU_APP_COORDINATION_SECRET';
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
  const prPaths = workflow.on.pull_request.paths;
  for (const path of prPaths)
    assert.ok(workflow.on.push.paths.includes(path), path);
  for (const path of ['apps/worlds/**', 'scripts/ci/worlds-release-pin.mjs']) {
    assert.ok(prPaths.includes(path), path);
  }
  for (const path of [
    'package.json',
    'bun.lock',
    'scripts/ci/cf-worker-settings.mjs',
  ]) {
    assert.ok(workflow.on.push.paths.includes(path), path);
    assert.ok(!prPaths.includes(path), path);
  }
  assert.ok(workflow.on.push.paths.includes('apps/worlds/**'));
  assert.deepEqual(Object.keys(workflow.on.workflow_dispatch.inputs).sort(), [
    'release',
    'source_sha',
  ]);
  assert.equal(workflow.on.workflow_dispatch.inputs.release.type, 'boolean');
  assert.equal(workflow.on.workflow_dispatch.inputs.release.default, false);
  assert.ok(
    workflow.on.push.paths.includes('scripts/ci/worlds-release-pin.mjs')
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
    group: reference.concurrency.group.replaceAll(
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

test('Worlds publishes only from an admitted exact main dispatch', () => {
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
  assert.match(deploy.if, /inputs\.source_sha == github\.sha/);
  // The production branch is retired: no job may publish from it.
  assert.doesNotMatch(JSON.stringify(workflow.jobs), /refs\/heads\/production/);
  assert.doesNotMatch(JSON.stringify(workflow.jobs), /vercel-production\.yaml/);
  const main = 'refs/heads/main';
  const sha = 'a'.repeat(40);
  const repository = 'tutur3u/platform';
  const workflowRef = (file, ref = main) =>
    `${repository}/.github/workflows/${file}@${ref}`;
  const admitted = { result: 'success', outputs: { publish: 'true' } };
  const dispatch = {
    event_name: 'workflow_dispatch',
    ref: main,
    workflow_ref: workflowRef(filename),
  };
  const canPublish = (
    github,
    inputs = { release: true, source_sha: sha },
    validation = admitted,
    mode = 'enforce'
  ) =>
    evaluateExpression(deploy.if, {
      github: { repository, sha, ...github },
      inputs,
      needs: { validate: validation },
      vars: { DEPLOY_COORDINATOR_MODE: mode },
    });
  assert.equal(canPublish(dispatch), true);
  assert.equal(
    canPublish(dispatch, { release: false, source_sha: sha }),
    false
  );
  assert.equal(canPublish(dispatch, { release: true, source_sha: '' }), false);
  assert.equal(
    canPublish(dispatch, { release: true, source_sha: 'b'.repeat(40) }),
    false
  );
  assert.equal(canPublish(dispatch, undefined, admitted, 'observe'), false);
  assert.equal(canPublish({ ...dispatch, event_name: 'push' }), false);
  assert.equal(
    canPublish({ ...dispatch, ref: 'refs/heads/production' }),
    false
  );
  assert.equal(
    canPublish({ ...dispatch, workflow_ref: workflowRef('other.yaml') }),
    false
  );
  assert.equal(canPublish(dispatch, undefined, { result: 'failure' }), false);
  assert.equal(
    canPublish(dispatch, undefined, { ...admitted, outputs: {} }),
    false
  );

  const admission = validate.steps.find(
    (step) => step.name === 'Admit the exact main dispatch and Worlds checks'
  );
  assert.match(admission.run, /requireMainDispatchPin/);
  assert.match(admission.run, /requireAppReleaseCi\(\{ appDir: 'apps\/worlds'/);
  assert.equal(admission.id, 'admit');
  assert.match(admission.run, /main_head=\$\{mainHead\}/);
  assert.equal(
    validate.outputs.main_head,
    '${{ steps.admit.outputs.main_head }}'
  );
  const pin = deploy.steps.find(
    (step) => step.name === 'Admit the exact main dispatch revision'
  );
  assert.equal(
    pin.env.PREVIOUS_MAIN_HEAD,
    '${{ needs.validate.outputs.main_head }}'
  );
  assert.match(pin.run, /\{ previousMainHead \}/);
  const policy = validate.steps.findIndex((step) => step.id === 'policy');
  assert.ok(validate.steps.indexOf(admission) < policy);
  assert.equal(
    validate.steps[policy].run,
    'node --experimental-strip-types scripts/ci/production-publication-policy.ts worlds-cloudflare.yaml "$GITHUB_STEP_SUMMARY"'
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
      .some((step) => step.run?.includes('requireMainDispatchPin'))
  );
  assert.ok(
    steps
      .slice(0, publish)
      .some((step) => step.run?.includes('worlds-release-pin.mjs'))
  );
  for (const name of identity.secrets.filter((name) => name !== CUSTODY)) {
    assert.equal(steps[publish].env[name], '${{ secrets.' + name + ' }}');
  }
  assert.equal(
    steps[publish].env[CUSTODY],
    "${{ steps.live.outputs.published == 'false' && secrets." +
      CUSTODY +
      " || '' }}"
  );
  assert.equal(
    steps[publish].env.ALREADY_PUBLISHED,
    '${{ steps.live.outputs.published }}'
  );
  // Absence is proven from Cloudflare's not-found codes, never a bare 404.
  const live = steps.findIndex((step) => step.id === 'live');
  assert.ok(live >= 0 && live < publish);
  assert.match(steps[live].run, /worlds-release-pin\.mjs presence/u);
  assert.doesNotMatch(steps[live].run, /\b404\b|curl/u);
  // No other step reads the coordination value.
  assert.equal(
    JSON.stringify(workflow).split(`secrets.${CUSTODY}`).length,
    2,
    'only the first upload reads the coordination secret'
  );
  assert.match(steps[publish].run, /--no-provision.*--message "\$GITHUB_SHA"/);
  // main is rechecked inside the publish step, after the coordinator check.
  assert.ok(
    steps[publish].run.indexOf('requireMainDispatchPin') <
      steps[publish].run.indexOf('cf deploy --prebuilt')
  );
  assert.ok(steps[publish].run.includes('requireMainDispatchPin'));
  assert.doesNotMatch(JSON.stringify(workflow), /\bwrang(?:ler)\b/i);
});

test('the coordination secret seeds only the first Worlds upload', () => {
  const publish = deploy.steps.find((step) =>
    step.run?.includes('cf deploy --prebuilt')
  );
  const script = publish.run.match(/<<'JS'\n([\s\S]*?)\nJS\n/u)[1];
  const dir = mkdtempSync(join(tmpdir(), 'worlds-secrets-'));
  const others = Object.fromEntries(
    identity.secrets
      .filter((name) => name !== CUSTODY)
      .map((name) => [name, `fixture-${name.toLowerCase()}`])
  );
  const run = (env) => {
    const file = join(dir, 'secrets.json');
    rmSync(file, { force: true });
    const result = spawnSync(
      process.execPath,
      ['--input-type=module', '-', file],
      {
        cwd: join(__dirname, '../../apps/worlds'),
        input: script,
        encoding: 'utf8',
        env: { PATH: process.env.PATH, ...others, ...env },
      }
    );
    return result.status === 0
      ? Object.keys(JSON.parse(readFileSync(file, 'utf8'))).sort()
      : result.stderr;
  };
  try {
    assert.deepEqual(
      run({ ALREADY_PUBLISHED: 'false', [CUSTODY]: 'fixture-coordination' }),
      [...identity.secrets].sort()
    );
    assert.deepEqual(
      run({ ALREADY_PUBLISHED: 'true', [CUSTODY]: '' }),
      Object.keys(others).sort()
    );
    assert.match(
      run({ ALREADY_PUBLISHED: 'true', [CUSTODY]: 'fixture-coordination' }),
      /must not be sent to a published Worker/u
    );
    assert.match(run({ ALREADY_PUBLISHED: 'false' }), /Missing Worker secret/u);
    assert.match(run({}), /Live Worker state unknown/u);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
