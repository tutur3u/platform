const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { test } = require('node:test');

const RETIRED_BINDINGS = [
  'MEET_AI_ENABLED_WORKSPACE_IDS',
  'MEET_AI_ALL_WORKSPACES',
];

test('retired Meet AI bindings do not occur in repository source or configuration', () => {
  const result = spawnSync(
    'git',
    [
      'grep',
      '-nI',
      '-F',
      ...RETIRED_BINDINGS.flatMap((name) => ['-e', name]),
      '--',
      '.',
      ':(exclude)scripts/check-meet-ai-containment-env.test.js',
    ],
    { cwd: path.join(__dirname, '..'), encoding: 'utf8' }
  );
  assert.ifError(result.error);
  assert.equal(result.status, 1, result.stdout || result.stderr);
});
