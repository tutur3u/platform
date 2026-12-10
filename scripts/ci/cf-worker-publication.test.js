const assert = require('node:assert/strict');
const test = require('node:test');
const {
  readAllWorkflows,
  readWorkflow,
} = require('./workflow-yaml-test-helper');

test('workflows that seal or verify Worker output watch the seal helper', () => {
  const helper = 'scripts/ci/cf-build-output-tree.mjs';
  const callers =
    /scripts\/ci\/(?:cf-build-output-tree|gateway-cf-publication|tasks-cf-upload|void-cf-output|void-cf-publisher)\.mjs\b/u;
  let checked = 0;
  for (const [file, workflow] of Object.entries(readAllWorkflows())) {
    if (
      !Object.values(workflow.jobs ?? {}).some((job) =>
        job.steps?.some((step) => callers.test(step.run ?? ''))
      )
    )
      continue;
    for (const event of ['pull_request', 'push']) {
      const paths = workflow.on?.[event]?.paths;
      if (!paths) continue;
      assert.ok(
        paths.includes(helper),
        `${file} ${event} must watch ${helper}`
      );
      checked++;
    }
  }
  assert.ok(checked > 0);
});

for (const app of [
  'cron-control',
  'devbox-control',
  'coordination',
  'deploy-coordinator',
]) {
  test(`${app} snapshots deployment settings around every publication`, () => {
    const steps = readWorkflow(`${app}-cloudflare.yaml`).jobs.deploy.steps;
    const before = steps.findIndex((step) =>
      step.run?.includes('cf-worker-settings.mjs before')
    );
    const after = steps.findIndex((step) =>
      step.run?.includes('cf-worker-settings.mjs after')
    );
    const marker = steps.findIndex((step) =>
      step.run?.includes('record-deployment-marker.ts')
    );
    const mutations = steps
      .map((step, index) =>
        /(?:wrangler|cf) (?:deploy|secret bulk)/.test(step.run ?? '')
          ? index
          : -1
      )
      .filter((index) => index >= 0);
    assert.ok(mutations.length > 0);
    assert.ok(before >= 0 && before < Math.min(...mutations));
    assert.ok(after > Math.max(...mutations) && marker > after);
    for (const index of [before, after])
      assert.equal(steps[index]['continue-on-error'], undefined);
    const evidence = steps.find(
      (step) => step.name === 'Retain settings and rollback evidence'
    );
    // Evidence is retained on every outcome except a publish the deployment
    // coordinator skipped, which produced none.
    assert.match(
      evidence.if,
      /^always\(\)(?: && steps\.coordinator\.outputs\.publish != 'false')?$/
    );
    assert.match(evidence.with.path, /settings-\*\.json$/);
  });
}

test('service deploy jobs pin the configured Cloudflare account by variable', () => {
  for (const app of [
    'cron-control',
    'devbox-control',
    'coordination',
    'deploy-coordinator',
  ]) {
    assert.equal(
      readWorkflow(`${app}-cloudflare.yaml`).jobs.deploy.env
        .CLOUDFLARE_ACCOUNT_ID,
      '${{ vars.CLOUDFLARE_ACCOUNT_ID }}'
    );
  }
});

for (const app of ['coordination', 'cron-control', 'devbox-control']) {
  test(`${app} skips artifact verification when the deploy coordinator declines publication`, () => {
    const steps = readWorkflow(`${app}-cloudflare.yaml`).jobs.deploy.steps;
    const download = steps.findIndex((step) =>
      step.uses?.startsWith('actions/download-artifact@')
    );
    const seal = steps.findIndex((step) =>
      step.run?.startsWith('node scripts/ci/cf-build-output-tree.mjs verify ')
    );
    const identity = steps.findIndex((step) =>
      step.run?.startsWith('node scripts/ci/cf-worker-parity.mjs ')
    );
    const publish = steps.findIndex((step) =>
      step.run?.includes('cf deploy --prebuilt')
    );
    assert.ok(
      download >= 0 && download < seal && seal < identity && identity < publish
    );
    for (const index of [download, seal, identity]) {
      assert.equal(
        steps[index].if,
        "steps.coordinator.outputs.publish != 'false'"
      );
    }
    assert.match(
      steps[publish].if,
      /^steps\.coordinator\.outputs\.publish != 'false'(?: && steps\.already-serving\.outputs\.reuse == 'false')?$/u
    );
  });
}
