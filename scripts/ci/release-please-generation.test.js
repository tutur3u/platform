const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { repoRoot } = require('./workflow-config-test-helpers.js');

const workflow = fs.readFileSync(
  path.join(repoRoot, '.github', 'workflows', 'release-please.yaml'),
  'utf8'
);

test('D191b: release generation never opens a PR or rewrites the held branch', () => {
  assert.match(
    workflow,
    /^ {2}release-please:\n {4}needs: \[check-ci\]\n(?: {4}#.*\n)+ {4}if: \$\{\{ false && /mu,
    'the PR-producing release-please job must be hard-gated off'
  );
});

test('release generation runs one at a time', () => {
  assert.match(
    workflow,
    /^concurrency:\n {2}group: release-please-production\n {2}cancel-in-progress: false$/mu
  );
});

test('release generation reads its admin PAT only from the branch-restricted environment', () => {
  // Repository secrets reach any pushed branch; the release-please environment
  // only releases RELEASE_PLEASE_TOKEN to main and production.
  assert.equal(
    (workflow.match(/^ {4}environment: release-please$/gmu) ?? []).length,
    1
  );
});
