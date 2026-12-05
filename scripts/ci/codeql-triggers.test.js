const assert = require('node:assert/strict');
const test = require('node:test');
const {
  events,
  workflows,
} = require('./protected-workflow-concurrency-helpers.js');
const { readWorkflow } = require('./workflow-yaml-test-helper.js');

test('CodeQL protected pushes are unfiltered and the PR path and label admission stays selective', () => {
  const workflow = readWorkflow('codeql.yml', { raw: true });
  const { push, pull_request: pull } = events(workflow);
  assert.deepEqual(push, { branches: ['main', 'production'] });
  assert.deepEqual(pull.paths, [
    'apps/database/**',
    'packages/auth*/**',
    'packages/internal-api/**',
    'packages/supabase/**',
    '**/middleware.ts',
    '**/proxy.ts',
    '**/app/api/**',
    '**/legacy-api-routes/**',
    'apps/api/**',
    'apps/gateway/**',
    '**/auth/**',
    '**/*auth*',
    '**/*crypto*',
    '**/*secret*',
    '**/*session*',
    '**/*token*',
    '**/*.sql',
    '.github/workflows/**',
    '.github/actions/**',
    '.github/codeql/**',
    'scripts/ci/codeql-*',
    'scripts/ci/security-paths.js',
    '!apps/docs/**',
    '!**/*.md',
    '!**/*.mdx',
  ]);
  assert.equal(pull['paths-ignore'], undefined);
  for (const job of [workflow.jobs.scope, workflow.jobs.analyze])
    assert.match(
      job.if,
      /contains\(github\.event\.pull_request\.labels\.\*\.name, 'ready-for-ci'\)/u
    );
  // The nightly baseline is unfiltered: security-checks.yaml schedules the
  // reusable workflow, which has no path filter on workflow_call.
  const security = workflows['security-checks.yaml'];
  assert.ok(events(security).schedule.length > 0);
  assert.equal(security.jobs.codeql.uses, './.github/workflows/codeql.yml');
});
