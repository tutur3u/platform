const assert = require('node:assert/strict');
const test = require('node:test');
const { evaluateExpression } = require('./github-expression-test-helper');
const { readWorkflow } = require('./workflow-yaml-test-helper');

const file = 'deploy-coordinator-cloudflare.yaml';
const workflow = readWorkflow(file);
const { validate, deploy } = workflow.jobs;
const sha = 'a'.repeat(40);
const ref = 'refs/heads/main';
const github = {
  event_name: 'workflow_dispatch',
  workflow_ref: `tutur3u/platform/.github/workflows/${file}@${ref}`,
  ref,
  sha,
};
const inputs = { release: true, source_sha: sha };

test('self-publication requires a direct opt-in main dispatch', () => {
  const dispatch = workflow.on.workflow_dispatch.inputs;
  assert.equal(dispatch.release.type, 'boolean');
  assert.equal(dispatch.release.default, false);
  assert.equal(dispatch.source_sha.type, 'string');
  assert.equal(dispatch.source_sha.default, '');
  assert.equal(deploy.needs, 'validate');
  const admits = (event = {}, args = {}, result = 'success', mode) =>
    evaluateExpression(deploy.if, {
      github: { ...github, ...event },
      inputs: { ...inputs, ...args },
      needs: { validate: { result } },
      vars: { DEPLOY_COORDINATOR_MODE: mode },
    });
  for (const mode of ['observe', 'enforce', undefined]) {
    assert.equal(admits({}, {}, 'success', mode), true);
  }
  for (const event_name of ['push', 'pull_request', 'workflow_call'])
    assert.equal(admits({ event_name }), false);
  for (const branch of ['production', 'topic'])
    assert.equal(admits({ ref: 'refs/heads/' + branch }), false);
  assert.equal(admits({ workflow_ref: 'another-caller' }), false);
  assert.equal(admits({}, { release: false }), false);
  for (const source_sha of ['', 'b'.repeat(40)])
    assert.equal(admits({}, { source_sha }), false);
  for (const status of ['cancelled', 'failure', 'skipped'])
    assert.equal(admits({}, {}, status), false);
});

test('release validation binds current main before the build', async () => {
  const { requireMainDispatchPin } =
    await import('./independent-release-ci.mjs');
  const env = {
    GITHUB_REPOSITORY: 'tutur3u/platform',
    GITHUB_EVENT_NAME: github.event_name,
    GITHUB_REF: ref,
    GITHUB_SHA: sha,
  };
  const main = () => ({ ref, object: { sha } });
  requireMainDispatchPin(env, sha, main);
  for (const source of ['', sha.slice(0, 12), sha.toUpperCase()])
    assert.throws(() => requireMainDispatchPin(env, source, main));
  assert.throws(() =>
    requireMainDispatchPin(env, sha, () => ({
      ref,
      object: { sha: 'b'.repeat(40) },
    }))
  );
  assert.equal(validate.permissions.actions, 'read');
  const commands = validate.steps.map((s) => s.run ?? s.with?.command ?? '');
  const index = commands.indexOf(
    'node scripts/ci/control-worker-release.mjs admit deploy-coordinator'
  );
  const admit = validate.steps[index];
  const install = commands.findIndex((s) => s.includes('bun install'));
  assert.ok(index >= 0 && index < install);
  assert.equal(evaluateExpression(admit.if, { inputs }), true);
  assert.equal(evaluateExpression(admit.if, { inputs: {} }), false);
  assert.equal(admit['continue-on-error'], undefined);
  assert.equal(admit.env.GH_TOKEN, '${{ github.token }}');
  assert.equal(admit.env.REQUESTED_SHA, '${{ inputs.source_sha }}');
  assert.equal(admit.env.INDEPENDENT_RELEASE, '${{ inputs.release || false }}');
  const stage = commands.findIndex((s) =>
    s.includes('cf-build-output-tree.mjs seal apps/deploy-coordinator')
  );
  assert.ok(stage > index);
  const upload = validate.steps[stage + 1];
  assert.match(upload.uses, /^actions\/upload-artifact@/);
  assert.equal(upload.with['include-hidden-files'], true);
  assert.equal(
    upload.with.name,
    'deploy-coordinator-worker-${{ github.event.pull_request.head.sha || github.sha }}'
  );
});

test('self-publication checks rollback and serving source in order', () => {
  assert.equal(deploy.environment, 'deploy-coordinator-production');
  assert.deepEqual(deploy.concurrency, {
    group: 'deploy-coordinator-cloudflare-production-deploy',
    'cancel-in-progress': false,
    queue: 'max',
  });
  assert.equal(deploy.steps[0].with.ref, '${{ github.sha }}');
  const download = deploy.steps.findIndex((s) =>
    s.uses?.startsWith('actions/download-artifact@')
  );
  assert.ok(download > 0);
  const artifact = deploy.steps[download].with;
  assert.equal(artifact.name, 'deploy-coordinator-worker-${{ github.sha }}');
  assert.equal(artifact.path, 'apps/deploy-coordinator/.cloudflare/output');
  let last = download;
  for (const part of [
    'cf-build-output-tree.mjs verify apps/deploy-coordinator',
    'cf-worker-parity.mjs apps/deploy-coordinator',
    'cf-worker-settings.mjs before ',
    'control-worker-release.mjs before deploy-coordinator',
    'cf deploy --prebuilt --mode production --no-provision --message "$GITHUB_SHA"',
    'cf-worker-settings.mjs after ',
    'control-worker-release.mjs verify deploy-coordinator',
    'https://deploy.tuturuuu.com/health',
    'record-deployment-marker.ts',
  ]) {
    const index = deploy.steps.findIndex((s) => s.run?.includes(part));
    assert.ok(index > last, part);
    const step = deploy.steps[index];
    assert.equal(step.if, undefined, part);
    if (part !== 'record-deployment-marker.ts')
      assert.equal(step['continue-on-error'], undefined, part);
    if (part.startsWith('control-worker-release.mjs before')) {
      assert.equal(step.env.GH_TOKEN, '${{ github.token }}');
      assert.equal(step.env.REQUESTED_SHA, '${{ inputs.source_sha }}');
      assert.equal(
        step.env.INDEPENDENT_RELEASE,
        '${{ inputs.release || false }}'
      );
    }
    last = index;
  }
  const evidence = deploy.steps.find(
    (s) => s.name === 'Retain settings and rollback evidence'
  );
  assert.equal(evidence.if, 'always()');
  assert.equal(evidence.with['if-no-files-found'], 'error');
});
