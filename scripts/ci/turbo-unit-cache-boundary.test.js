const assert = require('node:assert/strict');
const test = require('node:test');
const {
  cacheAction,
  cacheBindings,
  cacheTrust,
  secrets,
  workflow,
} = require('./turbo-unit-cache-test-helper');

test('cache trust rejects near-miss refs', (t) => {
  for (const ref of [
    'refs/heads/main ',
    'refs/heads/main/',
    'refs/heads/mainx',
    'refs/heads/main\t',
    'refs/heads/production2',
    'refs/remotes/origin/main',
    'refs/heads/feature/main',
    'refs/tags/production',
  ]) {
    assert.equal(
      cacheTrust(t, {
        event_name: 'workflow_dispatch',
        ref,
        actor: 'maintainer',
      }),
      'false',
      JSON.stringify(ref)
    );
  }
});

test('non-exact refs render no secrets in job or step bindings', (t) => {
  const exposed = [];
  for (const [event_name, ref] of [
    ['workflow_dispatch', 'refs/heads/Main'],
    ['workflow_dispatch', 'refs/heads/feature-x'],
    ['workflow_dispatch', 'refs/heads/dependabot/bun/example'],
    ['push', 'refs/heads/release-please--branches--main'],
  ]) {
    const { env, steps } = cacheBindings(t, {
      event_name,
      ref,
      actor: 'maintainer',
    });
    const bindings = [env, ...steps.flatMap((step) => [step.env, step.with])];
    if (
      bindings.some((entry) =>
        Object.values(entry).some((value) =>
          Object.values(secrets).some((secret) =>
            String(value).includes(secret)
          )
        )
      )
    ) {
      exposed.push(`${event_name} ${ref}`);
    }
  }
  assert.deepEqual(exposed, []);
});

test('cache credential references are confined to remote-cache action inputs', () => {
  const job = workflow.jobs['test-shards'];
  const cacheCredentials =
    /\b(?:TURBO_TOKEN|TURBO_CACHE_GHA_TOKEN|TURBO_TEAM|TURBO_REMOTE_CACHE_SIGNATURE_KEY)\b/u;
  const { steps, ...jobSettings } = job;
  assert.doesNotMatch(JSON.stringify(workflow.env ?? {}), cacheCredentials);
  assert.doesNotMatch(JSON.stringify(jobSettings), cacheCredentials);
  for (const { with: inputs, ...step } of steps) {
    assert.doesNotMatch(JSON.stringify(step), cacheCredentials, step.name);
    if (step.uses !== cacheAction) {
      assert.doesNotMatch(
        JSON.stringify(inputs ?? {}),
        cacheCredentials,
        step.name
      );
    }
  }
});

test('cache trust is classified in an isolated job before candidate steps', () => {
  const gate = workflow.jobs['cache-gate'];
  assert.ok(gate);
  assert.equal(gate['runs-on'], 'ubuntu-latest');
  assert.deepEqual(gate.permissions, {});
  for (const field of ['needs', 'env', 'environment', 'secrets', 'uses']) {
    assert.equal(gate[field], undefined, field);
  }
  assert.equal(gate.steps.length, 1);
  assert.equal(gate.steps[0].shell, 'bash');
  assert.equal(gate.steps[0].uses, undefined);
  assert.equal(gate.steps[0].env, undefined);
  assert.doesNotMatch(gate.steps[0].run, /\$\{\{|\b(?:git|source)\b/u);
  assert.doesNotMatch(JSON.stringify(gate), /secrets\.|GITHUB_ENV/u);
  assert.ok(workflow.jobs['test-shards'].needs.includes('cache-gate'));
});
