const assert = require('node:assert/strict');
const test = require('node:test');
const { readWorkflow } = require('./workflow-yaml-test-helper');

const workflow = readWorkflow('e2e-fixture-smoke-report-only.yaml');
const { paths } = workflow.on.pull_request;
const { steps } = workflow.jobs['meet-fixture-smoke'];

test('the fixture smoke runs for every package its pages load', () => {
  for (const name of [
    'ai',
    'icons',
    'internal-api',
    'meet-core',
    'office-sheets-core',
    'office-slides-core',
    'realtime',
    'satellite',
    'supabase',
    'types',
    'ui',
    'utils',
  ])
    assert.ok(paths.includes(`packages/${name}/**`), name);
  assert.ok(paths.includes('.github/actions/setup-bun-with-retry/**'));
  assert.ok(paths.includes('scripts/ci/run-with-backoff.sh'));
});

test('the JUnit report is a file inside the uploaded results', () => {
  const run = steps.find(({ id }) => id === 'e2e');
  const upload = steps.find(({ uses }) =>
    uses?.startsWith('actions/upload-artifact@')
  );
  assert.match(run.run, /--reporter=list,junit/u);
  assert.equal(
    `${run['working-directory']}/${run.env.PLAYWRIGHT_JUNIT_OUTPUT_NAME}`,
    `${upload.with.path}/junit.xml`
  );
});
