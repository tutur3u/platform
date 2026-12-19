const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const { planChecks } = require('./plan.js');

const ROOT = path.resolve(__dirname, '../..');
const GUARD = 'scripts/ci/production-migration-sql-guard.test.mjs';
const SIBLING = 'scripts/ci/independent-release-ci.test.mjs';

function context(existing) {
  const files = new Set(existing);
  return {
    base: 'abc123',
    oxfmtBinary: '/repo/node_modules/.bin/oxfmt',
    branch: 'chore/gate',
    exists: (file) => files.has(file),
    hasVitest: () => true,
    root: ROOT,
    readMeetDurableRoomTests: () => [],
  };
}

test('migration guard tests run in their own step, never beside other script tests', () => {
  const plan = planChecks(
    [
      { status: 'M', file: 'scripts/ci/production-migration-sql-guard.mjs' },
      { status: 'M', file: 'scripts/ci/independent-release-ci.mjs' },
    ],
    context([GUARD, SIBLING])
  );
  const scripts = plan.steps.find((step) => step.id === 'script-tests');
  const guard = plan.steps.find((step) => step.id === 'migration-guard-tests');
  assert.deepEqual(scripts.args, ['--test', '--test-concurrency=2', SIBLING]);
  assert.deepEqual(guard.args, ['--test', '--test-concurrency=2', GUARD]);
  assert.equal(guard.heavy, true);
});

test('a change to the guard alone plans no shared script-tests step', () => {
  const plan = planChecks(
    [{ status: 'M', file: 'scripts/ci/production-migration-sql-guard.mjs' }],
    context([GUARD])
  );
  assert.ok(!plan.steps.some((step) => step.id === 'script-tests'));
  assert.ok(plan.steps.some((step) => step.id === 'migration-guard-tests'));
});
