const assert = require('node:assert/strict');
const test = require('node:test');
const {
  readAllWorkflows,
  readWorkflow,
} = require('./workflow-yaml-test-helper');

// The seal helper, the receipt parser and the account preflight decide what a
// publication uploads and whether it may proceed.
const PUBLICATION_INPUTS = [
  'scripts/ci/cf-build-output-tree.mjs',
  'scripts/ci/cf-publication-command.mjs',
  'scripts/ci/cf-build-output-account.mjs',
];

test('workflows that seal, verify or publish Worker output watch the publication inputs', () => {
  const callers =
    /scripts\/ci\/(?:cf-build-output-(?:tree|account)|cf-publication-command|gateway-cf-publication|meet-frontend-release|tasks-cf-upload|void-cf-output|void-cf-publisher|wave1-cf-publisher)\.mjs\b/u;
  let checked = 0;
  for (const [file, workflow] of Object.entries(readAllWorkflows())) {
    const filters = ['pull_request', 'push'].flatMap((event) => {
      const paths = workflow.on?.[event]?.paths;
      return paths ? [[event, paths]] : [];
    });
    const publishes = Object.values(workflow.jobs ?? {}).some((job) =>
      job.steps?.some((step) => callers.test(step.run ?? ''))
    );
    const watchesSibling = filters.some(([, paths]) =>
      paths.some((path) => PUBLICATION_INPUTS.includes(path))
    );
    if (!publishes && !watchesSibling) continue;
    for (const [event, paths] of filters) {
      for (const input of PUBLICATION_INPUTS)
        assert.ok(
          paths.includes(input),
          `${file} ${event} must watch ${input}`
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
      app === 'deploy-coordinator'
        ? step.run?.includes('record-deployment-marker.ts')
        : step.id === 'verified'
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
