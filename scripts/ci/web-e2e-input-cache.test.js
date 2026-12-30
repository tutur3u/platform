const assert = require('node:assert/strict');
const test = require('node:test');
const { readWorkflow } = require('./workflow-yaml-test-helper');

// Each workflow used to keep its own copy of the Bun downloads and Chromium.
// The four together took about 5 GB of the 10 GB cache limit, and restoring a
// copy took as long as a fresh download.
const suites = {
  'e2e-smoke-report-only.yaml': 'e2e',
  'mail-e2e-report-only.yaml': 'e2e',
  'e2e-fixture-smoke-report-only.yaml': 'meet-fixture-smoke',
  'e2e-framework-report-only.yaml': 'e2e-strict-cache',
};

for (const [file, jobName] of Object.entries(suites)) {
  test(`${file} downloads Bun packages and Chromium without its own cache`, () => {
    const { steps } = readWorkflow(file).jobs[jobName];
    for (const step of steps) {
      if (!step.uses?.startsWith('actions/cache')) continue;
      assert.doesNotMatch(step.with.path, /\.bun|ms-playwright/, step.name);
    }
    const setup = steps.find((step) =>
      step.uses?.startsWith('./.github/actions/setup-bun-with-retry')
    );
    assert.equal(setup.with['package-cache-enabled'], 'false');
    assert.equal(setup.with['bun-version'], '1.5.0');

    const install = steps.filter((step) =>
      /bun install --frozen-lockfile/.test(step.run ?? '')
    );
    assert.equal(install.length, 1);
    assert.equal(install[0].if, undefined);
    const chromium = steps.filter((step) =>
      /(?:playwright|e2e-web) install .*chromium/.test(step.run ?? '')
    );
    assert.equal(chromium.length, 1);
    assert.equal(chromium[0].if, undefined);
  });
}

test('the Web E2E smoke runs trusted main source only', () => {
  assert.equal(
    readWorkflow('e2e-smoke-report-only.yaml').jobs.e2e.if,
    "github.ref == 'refs/heads/main' && github.repository == 'tutur3u/platform'"
  );
});
