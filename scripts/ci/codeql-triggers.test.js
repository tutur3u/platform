const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {
  events,
  workflows,
} = require('./protected-workflow-concurrency-helpers.js');
const { readWorkflow } = require('./workflow-yaml-test-helper.js');

test('CodeQL protected pushes are unfiltered and the PR path and label admission stays selective', () => {
  const workflow = readWorkflow('codeql.yml', { raw: true });
  const { push, pull_request: pull } = events(workflow);
  assert.deepEqual(events(workflow).merge_group, {
    types: ['checks_requested'],
  });
  assert.deepEqual(push, { branches: ['main'] });
  assert.deepEqual(pull.paths, [
    'apps/database/**',
    'apps/desktop/**',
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
    'scripts/desktop-canary/**',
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

test('Desktop PRs select JavaScript/TypeScript and merge groups keep full coverage', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codeql-desktop-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const changed = path.join(dir, 'changed');
  function languages(event, file) {
    fs.writeFileSync(changed, `${file}\n`);
    const output = execFileSync(
      process.execPath,
      [require.resolve('./security-paths.js'), 'scope'],
      {
        encoding: 'utf8',
        env: { CHANGED_FILES_FILE: changed, GITHUB_EVENT_NAME: event },
      }
    );
    assert.match(output, /^codeql=true$/mu);
    return JSON.parse(output.match(/^codeql_languages=(.+)$/mu)[1]);
  }

  for (const file of [
    'apps/desktop/app/src/main/account-person.ts',
    'apps/desktop/app/pages/test/chat-answer.test.tsx',
    'scripts/desktop-canary/ci-sign.mjs',
    'scripts/desktop-canary/ci-transport.test.mjs',
  ]) {
    assert.deepEqual(
      languages('pull_request', file),
      ['javascript-typescript'],
      file
    );
  }
  assert.deepEqual(
    languages('merge_group', 'scripts/desktop-canary/ci-sign.mjs'),
    ['actions', 'javascript-typescript', 'python']
  );
});
