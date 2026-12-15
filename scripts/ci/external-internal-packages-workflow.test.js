const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { evaluateExpression } = require('./github-expression-test-helper.js');
const { repoRoot } = require('./workflow-config-test-helpers.js');
const { readWorkflow } = require('./workflow-yaml-test-helper.js');

test('fork package smoke builds use a secretless compatibility path', () => {
  const workflow = fs.readFileSync(
    path.join(
      repoRoot,
      '.github',
      'workflows',
      'external-internal-packages.yaml'
    ),
    'utf8'
  );

  assert.match(
    workflow,
    /IS_FORK_PULL_REQUEST:\s*\$\{\{\s*github\.event_name\s*==\s*'pull_request'\s*&&\s*github\.event\.pull_request\.head\.repo\.full_name\s*!=\s*github\.repository\s*\}\}/
  );
  assert.match(workflow, /permissions:\n {2}contents: read/);
  assert.match(
    workflow,
    /- name: Build Project Artifacts \(Fork\)\n {8}if: env\.IS_FORK_PULL_REQUEST == 'true'/
  );
  assert.match(
    workflow,
    /NEXT_PUBLIC_SUPABASE_URL: http:\/\/127\.0\.0\.1:54321/
  );
  assert.equal(
    (workflow.match(/if: env\.IS_FORK_PULL_REQUEST != 'true'/g) ?? []).length,
    1,
    'the trusted build step must remain trusted-only'
  );
  // The build never read the pulled Vercel preview environment, and pulling
  // it exposed an account token and preview values to pull request code.
  assert.doesNotMatch(workflow, /secrets\.VERCEL_|vercel pull/u);
});

const external = readWorkflow('external-internal-packages.yaml', { raw: true });
const { steps } = external.jobs.Build;
const identify = steps.find((step) => step.id === 'toolchain');
const restore = steps.find(
  (step) => step.uses === './.github/actions/setup-turbo-fallback-cache'
);

test('External archives use the local build toolchain', (t) => {
  const { localRun } = require('../turbo-local');
  const { scripts } = require('../../package.json');
  const { tasks, remoteCache } = require('../../turbo.json');
  assert.equal(scripts['turbo:local'], 'node scripts/turbo-local.js');
  assert.equal(remoteCache.enabled, false);
  assert.ok(tasks.build.env.includes('TUTURUUU_NATIVE_TOOLCHAIN'));

  const node = steps.find((step) =>
    step.uses?.startsWith('actions/setup-node@')
  );
  assert.ok(node && steps.indexOf(node) < steps.indexOf(identify));
  assert.ok(steps.indexOf(identify) < steps.indexOf(restore));
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'external-cache-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const output = path.join(dir, 'output');
  function probe(extra = {}) {
    execFileSync('bash', ['-c', identify.run], {
      cwd: repoRoot,
      env: { PATH: process.env.PATH, GITHUB_OUTPUT: output, ...extra },
      timeout: 10_000,
    });
  }
  probe({ TURBO_CACHE: 'local:r,remote:rw' });
  probe({ TURBO_FORCE: 'true' });
  assert.equal(fs.existsSync(output), false);
  probe();
  const { env } = localRun(['run', 'build'], {});
  const key = env.TUTURUUU_NATIVE_TOOLCHAIN;
  assert.match(key, /^[0-9a-f]{64}$/u);
  assert.equal(fs.readFileSync(output, 'utf8'), `key=${key}\n`);
  assert.deepEqual(restore.with, {
    family: 'external-build-${{ steps.toolchain.outputs.key }}',
  });
});

test('the optional External archive never gates either build', () => {
  for (const [fork, actor, allowed] of [
    ['false', 'maintainer', true],
    ['true', 'contributor', false],
    ['false', 'dependabot[bot]', false],
  ]) {
    const env = { IS_FORK_PULL_REQUEST: fork };
    const scope = { env, github: { actor } };
    assert.equal(evaluateExpression(identify.if, scope), allowed);
  }
  assert.equal(identify['continue-on-error'], true);
  assert.equal(
    restore.if,
    "steps.toolchain.outcome == 'success' && steps.toolchain.outputs.key != ''"
  );
  for (const [outcome, key, expected] of [
    ['success', '', false],
    ['failure', 'a'.repeat(64), false],
    ['skipped', '', false],
    ['success', 'a'.repeat(64), true],
  ]) {
    assert.equal(
      evaluateExpression(restore.if, {
        steps: { toolchain: { outcome, outputs: { key } } },
      }),
      expected
    );
  }
  for (const event of ['push', 'pull_request']) {
    for (const file of ['scripts/turbo-local.js', 'scripts/turbo-platform.js'])
      assert.ok(external.on[event].paths.includes(file));
  }
  assert.equal(restore['continue-on-error'], true);
  const builds = steps.filter(
    (step) => step.uses === './.github/actions/run-with-turbo-remote-cache'
  );
  assert.deepEqual(
    builds.map((step) => step.if),
    ["env.IS_FORK_PULL_REQUEST == 'true'", "env.IS_FORK_PULL_REQUEST != 'true'"]
  );
  for (const build of builds) {
    assert.ok(steps.indexOf(restore) < steps.indexOf(build));
    assert.deepEqual(build.with, {
      command:
        'bun turbo:local run build --concurrency=2 --filter=@tuturuuu/external',
    });
    assert.equal(build['continue-on-error'], undefined);
  }
  assert.doesNotMatch(
    JSON.stringify(external),
    /(?:vars|secrets)\.(?:TURBO_|TUTURUUU_TURBO_|VERCEL_ARTIFACTS_)/u
  );
});

test('a failed toolchain probe skips the archive and preserves a failing build exit', (t) => {
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'optional-probe-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const output = path.join(dir, 'output');
  const env = {
    PATH: dir + path.delimiter + process.env.PATH,
    GITHUB_OUTPUT: output,
  };
  for (const script of [
    'exit 29',
    'echo invalid',
    'echo ' + 'f'.repeat(64) + '\nexit 29',
  ]) {
    fs.writeFileSync(path.join(dir, 'node'), '#!/bin/sh\n' + script + '\n', {
      mode: 0o700,
    });
    const probe = spawnSync('bash', ['-c', identify.run], {
      cwd: repoRoot,
      env,
      timeout: 10000,
    });
    assert.equal(probe.status, 0);
    assert.equal(fs.existsSync(output), false);
  }
  const build = steps.find(
    (step) => step.uses === './.github/actions/run-with-turbo-remote-cache'
  );
  const action = readWorkflow(
    '../actions/run-with-turbo-remote-cache/action.yml',
    { raw: true }
  );
  fs.writeFileSync(path.join(dir, 'bun'), '#!/bin/sh\nexit 43\n', {
    mode: 0o700,
  });
  const result = spawnSync('bash', ['-c', action.runs.steps[0].run], {
    cwd: repoRoot,
    env: {
      ...env,
      TURBO_CACHE_INPUT_API: '',
      TURBO_CACHE_INPUT_TOKEN: '',
      TURBO_CACHE_INPUT_TEAM: '',
      TURBO_CACHE_INPUT_SIGNATURE_KEY: '',
      TURBO_CACHE_REQUIRE_SIGNATURE: 'false',
      TURBO_CACHE_COMMAND: build.with.command,
    },
    timeout: 10000,
  });
  assert.equal(result.status, 43);
});
