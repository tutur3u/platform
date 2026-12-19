const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { nodeScriptTests } = require('./plan-tests.js');
const {
  isPausedImplementationTest,
  isPausedTanstackToolingTest,
} = require('../paused-runtimes.js');
const { discoverScriptTests } = require('../run-script-tests.js');

const ROOT = path.resolve(__dirname, '../..');
const exists = (file) => fs.existsSync(path.join(ROOT, file));

const TANSTACK = [
  'scripts/check-tanstack-api-access',
  'scripts/generate-tanstack-route-tree',
  'scripts/run-tanstack-e2e-docker',
  'scripts/tanstack-cutover-gates',
  'scripts/tanstack-migration-manifest',
];
const DOCKER = 'scripts/check-docker-web';
const NORMAL = 'scripts/check-source-size';

test('check:changed skips only the paused TanStack cutover tooling tests', () => {
  for (const stem of [...TANSTACK, DOCKER, NORMAL])
    assert.ok(exists(`${stem}.test.js`), stem);
  const sources = [...TANSTACK, DOCKER, NORMAL].map((stem) => `${stem}.js`);
  assert.deepEqual(nodeScriptTests(sources, exists), [
    `${DOCKER}.test.js`,
    `${NORMAL}.test.js`,
  ]);
  // A changed test file is selected directly, unless it is TanStack tooling.
  const changedTests = [...TANSTACK, DOCKER, NORMAL].map(
    (stem) => `${stem}.test.js`
  );
  assert.deepEqual(nodeScriptTests(changedTests, exists), [
    `${DOCKER}.test.js`,
    `${NORMAL}.test.js`,
  ]);
});

test('the TanStack skip narrows the default script-test discovery', () => {
  for (const stem of TANSTACK) {
    const file = `${stem}.test.js`;
    assert.equal(isPausedImplementationTest(file), true, file);
    assert.equal(isPausedTanstackToolingTest(file), true, file);
  }
  // check-docker* is paused for test:scripts but stays selectable here.
  assert.equal(isPausedImplementationTest(`${DOCKER}.test.js`), true);
  assert.equal(isPausedTanstackToolingTest(`${DOCKER}.test.js`), false);
  assert.equal(isPausedTanstackToolingTest(`${NORMAL}.test.js`), false);
  // scripts/ci policy tests are never paused, whatever their name.
  assert.equal(
    isPausedTanstackToolingTest('scripts/ci/tanstack-policy.test.js'),
    false
  );
  const discovered = new Set(discoverScriptTests({ repoRoot: ROOT }));
  for (const file of discovered)
    assert.equal(isPausedTanstackToolingTest(file), false, file);
});
