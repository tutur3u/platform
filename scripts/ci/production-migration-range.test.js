const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} = require('node:fs');
const { tmpdir } = require('node:os');
const { dirname, join } = require('node:path');
const { test } = require('node:test');
const { pathToFileURL } = require('node:url');
const {
  evaluateExpression,
  renderTemplate,
} = require('./github-expression-test-helper');
const { readWorkflow } = require('./workflow-yaml-test-helper');

const workflowName = 'supabase-production.yaml';
const repoRoot = join(__dirname, '..', '..');
const migration =
  'apps/database/supabase/migrations/20261206000000_example.sql';
const earlierMigration =
  'apps/database/supabase/migrations/20261205000000_earlier.sql';
const unicodeMigration =
  'apps/database/supabase/migrations/20261206000001_thêm_bảng.sql';
const script = 'apps/database/scripts/confirm-reset.js';
const guardCondition = "steps.migration_diff.outputs.has_migrations == 'true'";

function workflowDecision(changedFiles, eventName = 'workflow_run') {
  return execFileSync(
    process.execPath,
    [
      '--experimental-strip-types',
      '--input-type=module',
      '--eval',
      `import { getWorkflowDecision } from ${JSON.stringify(pathToFileURL(join(repoRoot, 'tuturuuu.ts')).href)};
       const input = JSON.parse(process.argv[1]);
       console.log(JSON.stringify(getWorkflowDecision(input)));`,
      JSON.stringify({ changedFiles, eventName, workflowName }),
    ],
    { encoding: 'utf8' }
  );
}

for (const [name, paths, expectedPaths] of [
  ['script only', [script], []],
  ['test only', ['apps/database/scripts/confirm-reset.test.mjs'], []],
  ['docs only', ['apps/database/supabase/migrations/README.md'], []],
  ['seed only', ['apps/database/supabase/seed.sql'], []],
  ['config only', ['apps/database/supabase/config.toml'], []],
  ['migration only', [migration], [migration]],
  ['mixed', [script, migration], [migration]],
]) {
  test(`production classification: ${name}`, () => {
    const result = JSON.parse(workflowDecision(paths));
    assert.equal(result.shouldRun, expectedPaths.length > 0, result.reason);
    assert.deepEqual(result.matchedPaths, expectedPaths);
  });
}

test('unknown paths cannot automatically enqueue the production writer', () => {
  const result = JSON.parse(workflowDecision(null));
  assert.equal(result.shouldRun, false, result.reason);
  assert.match(result.reason, /unavailable/);
});

test('the manual migration dispatch retains its explicit path bypass', () => {
  const result = JSON.parse(workflowDecision(null, 'workflow_dispatch'));
  assert.equal(result.shouldRun, true, result.reason);
});

function git(cwd, args) {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'production-migration-range-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  git(dir, ['init', '-q']);
  git(dir, ['config', 'user.name', 'CI Fixture']);
  git(dir, ['config', 'user.email', 'ci@example.com']);
  git(dir, ['config', 'core.hooksPath', '/dev/null']);
  git(dir, ['config', 'commit.gpgsign', 'false']);
  git(dir, ['config', 'core.quotePath', 'true']);
  const base = commit(earlierMigration, 'select 0;\n');

  function commit(file, content) {
    const path = join(dir, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
    git(dir, ['add', '--', file]);
    git(dir, ['commit', '-qm', file]);
    return git(dir, ['rev-parse', 'HEAD']);
  }

  return { dir, base, commit };
}

function getWriterGuard() {
  const { steps } = readWorkflow(workflowName).jobs.deploy;
  const guardIndex = steps.findIndex((step) => step.id === 'migration_diff');
  assert.ok(
    guardIndex > 0,
    'writer must check the migration diff after checkout'
  );
  assert.equal(steps[0].with['fetch-depth'], 0);
  assert.equal(steps[0].with['persist-credentials'], false);
  assert.equal(guardIndex, 1, 'only checkout may precede the diff guard');
  const guard = steps[guardIndex];
  assert.equal(
    guard.env.BASE_SHA,
    '${{ needs.evaluate-prerequisites.outputs.base_sha }}'
  );
  assert.equal(
    guard.env.TARGET_SHA,
    '${{ needs.evaluate-prerequisites.outputs.target_sha }}'
  );
  assert.doesNotMatch(JSON.stringify(guard), /secrets\.|DATABASE_AFFECTED/);
  const marker = steps.find(
    (step) => step.name === 'Record successful production migration marker'
  );
  assert.ok(
    marker.if?.split(' && ').includes(guardCondition),
    'the marker requires migration SQL'
  );
  return guard;
}

function runWriterGuard(
  data,
  {
    base = data.base,
    target,
    cwd = data.dir,
    env = {},
    requested = false,
    eventName = 'workflow_dispatch',
  }
) {
  const guard = getWriterGuard();
  const output = join(data.dir, 'github-output');
  const summary = join(data.dir, 'summary');
  const result = spawnSync('bash', ['-c', guard.run], {
    cwd,
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH,
      BASE_SHA: base,
      TARGET_SHA: target,
      SYNC_REQUESTED: renderTemplate(guard.env.SYNC_REQUESTED, {
        github: { event_name: eventName },
        inputs: { sync_ai_provider_login_passwords: requested },
      }),
      GITHUB_OUTPUT: output,
      GITHUB_STEP_SUMMARY: summary,
      ...env,
    },
  });
  return { ...result, output, summary };
}

function readGuardOutputs(output) {
  return Object.fromEntries(
    readFileSync(output, 'utf8')
      .trimEnd()
      .split('\n')
      .map((line) => line.split('='))
  );
}

test('empty writer diff succeeds before any credential-bearing step', (t) => {
  const data = fixture(t);
  const target = data.commit(script, 'reset logic');
  const result = runWriterGuard(data, { target });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(result.output, 'utf8'), 'has_migrations=false\n');
  assert.match(result.stdout, /no pending migration SQL/);
});

test('writer proceeds when the marker-to-target diff contains migration SQL', (t) => {
  const data = fixture(t);
  data.commit(migration, 'select 1;\n');
  const target = data.commit(script, 'reset logic');
  const result = runWriterGuard(data, { target });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(result.output, 'utf8'), 'has_migrations=true\n');
});

test('git path settings do not change the writer decision', (t) => {
  const data = fixture(t);
  const target = data.commit(migration, 'select 1;\n');
  for (const name of [
    'GIT_LITERAL_PATHSPECS',
    'GIT_GLOB_PATHSPECS',
    'GIT_NOGLOB_PATHSPECS',
    'GIT_ICASE_PATHSPECS',
  ]) {
    const result = runWriterGuard(data, { target, env: { [name]: '1' } });
    assert.equal(result.status, 0, `${name}: ${result.stdout}`);
    assert.equal(readGuardOutputs(result.output).has_migrations, 'true', name);
    rmSync(result.output);
  }
});

test('writer rejects a target that lists no migration SQL', (t) => {
  const data = fixture(t);
  git(data.dir, ['rm', '-q', '--', earlierMigration]);
  const target = data.commit(script, 'reset logic');
  const result = runWriterGuard(data, { target });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /target lists no migration SQL/);
  assert.throws(() => readFileSync(result.output), { code: 'ENOENT' });
});

test('writer rejects a marker off the target history before emitting operation flags', (t) => {
  const data = fixture(t);
  const marker = data.commit(migration, 'select 1;\n');
  git(data.dir, ['switch', '--detach', data.base]);
  const target = data.commit(script, 'reset logic');
  const result = runWriterGuard(data, {
    base: marker,
    target,
    requested: true,
  });
  assert.equal(result.status, 1, result.stderr);
  assert.match(
    result.stdout,
    /marker must be an ancestor of the checked-out target/
  );
  assert.throws(() => readFileSync(result.output), { code: 'ENOENT' });
});

function gitDiffFailureEnv(dir) {
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  writeFileSync(
    join(bin, 'git'),
    '#!/bin/sh\nif [ "$1" = diff ] || [ "$3" = diff ]; then exit 128; fi\nexec "$REAL_GIT" "$@"\n',
    { mode: 0o755 }
  );
  const realGit = execFileSync('sh', ['-c', 'command -v git'], {
    encoding: 'utf8',
  }).trim();
  return { PATH: `${bin}:${process.env.PATH}`, REAL_GIT: realGit };
}

test('writer rejects a missing marker, shallow checkout, or failed git diff', (t) => {
  const data = fixture(t);
  const migrationSha = data.commit(migration, 'select 1;\n');
  const target = data.commit(script, 'reset logic');
  const shallow = join(data.dir, 'shallow');
  git(data.dir, [
    'clone',
    '--quiet',
    '--depth',
    '2',
    pathToFileURL(data.dir).href,
    shallow,
  ]);
  for (const [options, error] of [
    [{ base: '' }, /full marker and target SHAs/],
    [{ cwd: shallow, base: migrationSha }, /full Git history/],
    [{ env: gitDiffFailureEnv(data.dir) }, /Unable to diff migration SQL/],
  ]) {
    const result = runWriterGuard(data, { target, ...options });
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stdout, error);
    assert.throws(() => readFileSync(result.output), { code: 'ENOENT' });
  }
});

test('the prerequisite resolver fails when there is no successful production marker', (t) => {
  const data = fixture(t);
  const evaluate = readWorkflow(workflowName).jobs['evaluate-prerequisites'];
  const step = evaluate.steps.find(({ id }) => id === 'changed_files');
  const output = join(data.dir, 'github-output');
  const result = spawnSync('bash', ['-c', step.run], {
    cwd: repoRoot,
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH,
      GITHUB_EVENT_NAME: 'workflow_dispatch',
      GITHUB_OUTPUT: output,
      TARGET_SHA: data.base,
      WORKFLOW_NAME: workflowName,
    },
  });
  assert.equal(result.status, 1, result.stderr);
  assert.match(
    result.stderr,
    /Required deployment marker range is unavailable/
  );
  assert.throws(() => readFileSync(output), { code: 'ENOENT' });
});

test('a non-ASCII migration resolves from Git and selects the evaluator and writer', (t) => {
  const data = fixture(t);
  data.commit(unicodeMigration, 'select 1;\n');
  const target = data.commit(script, 'reset logic');
  const evaluate = readWorkflow(workflowName).jobs['evaluate-prerequisites'];
  const step = evaluate.steps.find(({ id }) => id === 'changed_files');
  assert.equal(
    evaluate.outputs.base_sha,
    '${{ steps.changed_files.outputs.base_sha }}'
  );
  const output = join(data.dir, 'github-output');
  const preload = join(data.dir, 'marker.mjs');
  writeFileSync(
    preload,
    `
    globalThis.fetch = async (url) => {
      const path = new URL(url).pathname;
      if (path.endsWith('/deployments')) return Response.json([{
        sha: '${data.base}',
        payload: { markerKind: 'deployment', refName: 'production', workflowName: '${workflowName}' },
        statuses_url: 'https://api.github.invalid/marker/statuses',
      }]);
      if (path === '/marker/statuses') return Response.json([{ state: 'success' }]);
      throw new Error('unexpected request: ' + url);
    };
  `
  );
  const args = ['-c', `${step.run} --root-dir "$FIXTURE_ROOT"`];
  const options = {
    cwd: repoRoot,
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH,
      FIXTURE_ROOT: data.dir,
      GITHUB_API_URL: 'https://api.github.invalid',
      GITHUB_EVENT_NAME: 'workflow_dispatch',
      GITHUB_OUTPUT: output,
      GITHUB_REPOSITORY: 'fixture/repository',
      GITHUB_TOKEN: 'fixture',
      NODE_OPTIONS: `--import=${pathToFileURL(preload).href}`,
      RUNNER_TEMP: data.dir,
      TARGET_SHA: target,
      WORKFLOW_NAME: workflowName,
    },
  };
  const result = spawnSync('bash', args, options);
  assert.equal(result.status, 0, result.stderr);
  const outputs = Object.fromEntries(
    readFileSync(output, 'utf8')
      .trimEnd()
      .split('\n')
      .map((line) => line.split('='))
  );
  assert.equal(outputs.base_sha, data.base);
  assert.equal(outputs.head_sha, target);
  assert.equal(outputs.changed_files_source, 'deployment-marker');
  const files = readFileSync(outputs.changed_files_path, 'utf8')
    .trimEnd()
    .split('\n');
  assert.deepEqual(files, [script, unicodeMigration]);
  const decision = JSON.parse(workflowDecision(files));
  assert.equal(decision.shouldRun, true, decision.reason);
  assert.deepEqual(decision.matchedPaths, [unicodeMigration]);
  const guard = runWriterGuard(data, { target });
  assert.equal(guard.status, 0, guard.stderr);
  assert.equal(readGuardOutputs(guard.output).has_migrations, 'true');

  const failed = spawnSync('bash', args, {
    ...options,
    env: { ...options.env, ...gitDiffFailureEnv(data.dir) },
  });
  assert.equal(failed.status, 1, failed.stderr);
  assert.match(failed.stderr, /git could not diff/);
});

for (const {
  name,
  pending,
  requested,
  refused = false,
  failed = false,
  automatic = false,
} of [
  { name: 'sync only', pending: false, requested: true },
  { name: 'migration and sync', pending: true, requested: true },
  { name: 'migration only', pending: true, requested: false },
  { name: 'empty and unrequested', pending: false, requested: false },
  {
    name: 'requested sync skipped by coordinator',
    pending: false,
    requested: true,
    refused: true,
  },
  {
    name: 'requested sync failed',
    pending: false,
    requested: true,
    failed: true,
  },
  {
    name: 'automatic run cannot request sync',
    pending: false,
    requested: true,
    automatic: true,
  },
]) {
  test(`rendered writer steps: ${name}`, (t) => {
    const data = fixture(t);
    const target = data.commit(pending ? migration : script, 'fixture');
    const eventName = automatic ? 'workflow_run' : 'workflow_dispatch';
    const guard = runWriterGuard(data, { target, requested, eventName });
    assert.equal(guard.status, 0, guard.stderr);
    const outputs = readGuardOutputs(guard.output);
    const workflow = readWorkflow(workflowName);
    const { steps } = workflow.jobs.deploy;
    const scope = {
      github: { event_name: eventName, ref: 'refs/heads/production' },
      inputs: { sync_ai_provider_login_passwords: requested },
      steps: {
        migration_diff: { outputs },
        coordinator: { outputs: { publish: String(!refused) } },
      },
      vars: { DEPLOY_COORDINATOR_MODE: 'enforce' },
    };
    const active = (step) => evaluateExpression(step.if, scope);
    const step = (name) => {
      const match = steps.find((entry) => entry.name === name);
      assert.ok(match, name);
      return match;
    };
    const sync = step('Sync AI provider login role passwords');
    const requireSync = step('Require requested password sync to complete');
    const mutation = step('Deploy migrations to production');
    const marker = step('Record successful production migration marker');
    assert.ok(steps.indexOf(mutation) < steps.indexOf(sync));
    assert.ok(steps.indexOf(sync) < steps.indexOf(requireSync));
    assert.ok(steps.indexOf(requireSync) < steps.indexOf(marker));
    for (const entry of steps.filter((item) =>
      /secrets\./.test(JSON.stringify(item.env ?? {}))
    )) {
      assert.ok(
        steps.indexOf(entry) > 1,
        `${entry.name} must follow the Git proof`
      );
    }
    const manualSync = requested && !automatic;
    const expectsSync = manualSync && !refused;
    assert.equal(active(step('Use Node.js 24')), pending || manualSync);
    assert.equal(
      active(step('Register with the deployment coordinator')),
      pending || manualSync
    );
    assert.equal(
      active(step('Check the deployment coordinator lease')),
      (pending || manualSync) && !refused
    );
    const requiresConnection = (pending || manualSync) && !refused;
    assert.equal(active(step('Setup Supabase CLI')), requiresConnection);
    assert.equal(active(mutation), requiresConnection);
    assert.equal(active(marker), pending && !refused);
    assert.equal(active(sync), expectsSync);
    assert.equal(outputs.sync_requested, manualSync ? 'true' : undefined);
    if (manualSync && !pending)
      assert.match(readFileSync(guard.summary, 'utf8'), /sync only/);
    if (requiresConnection) {
      const calls = join(data.dir, 'supabase-calls');
      const ci = join(data.dir, 'scripts/ci');
      mkdirSync(ci, { recursive: true });
      for (const file of [
        'check-pending-migrations.mjs',
        'production-migration-only.mjs',
      ]) {
        writeFileSync(join(ci, file), readFileSync(join(__dirname, file)));
      }
      writeFileSync(
        join(ci, 'deploy-coordinator-client.mjs'),
        `import { appendFileSync, existsSync } from 'node:fs';
const { CALLS, DEPLOY_COORDINATOR_MODE, DC_PROJECT, DC_ENVIRONMENT } = process.env;
if (DEPLOY_COORDINATOR_MODE !== 'enforce' || DC_PROJECT !== 'database' ||
    DC_ENVIRONMENT !== 'production' || process.argv[2] !== 'check') process.exit(2);
appendFileSync(CALLS, 'lease check\\n');
if (existsSync(CALLS + '.revoked')) process.exit(1);`
      );
      writeFileSync(
        join(data.dir, 'supabase'),
        `#!/bin/sh
echo "$*" >> "$CALLS"
if [ "$1" = migration ]; then
  if [ "$CASE" = revoke ]; then touch "$CALLS.revoked"; fi
  remote=""
  if grep -q '^db push' "$CALLS" && [ "$CASE" != unchanged ]; then
    remote=20261206000000
  fi
  cat <<LEDGER
Local | Remote | Time (UTC)
------|--------|-----------
20261205000000 | 20261205000000 | 2026-12-05 00:00:00
20261206000000 | $remote | 2026-12-06 00:00:00
LEDGER
fi
`,
        { mode: 0o755 }
      );
      const perform = (scenario) =>
        spawnSync('bash', ['-e', '-c', mutation.run], {
          cwd: data.dir,
          env: {
            PATH: `${data.dir}:${process.env.PATH}`,
            CASE: scenario,
            CALLS: calls,
            BASE_SHA: data.base,
            GITHUB_SHA: target,
            GITHUB_WORKSPACE: data.dir,
            EXPECTED_PENDING_VERSIONS:
              scenario === 'wrong'
                ? '["20261205000000"]'
                : '["20261206000000"]',
            HAS_MIGRATIONS: renderTemplate(mutation.env.HAS_MIGRATIONS, scope),
            PRODUCTION_PROJECT_ID: 'nzamlzqfdwaaxdefwraj',
          },
          encoding: 'utf8',
        });
      const result = perform('ok');
      assert.equal(result.status, 0, result.stderr);
      assert.deepEqual(readFileSync(calls, 'utf8').trimEnd().split('\n'), [
        'link --project-ref nzamlzqfdwaaxdefwraj',
        ...(pending
          ? [
              'migration list --remote',
              'lease check',
              'db push --remote --include-all --yes',
              'migration list --remote',
            ]
          : []),
      ]);
      if (pending && !requested) {
        for (const scenario of ['wrong', 'unchanged', 'revoke']) {
          writeFileSync(calls, '');
          assert.equal(perform(scenario).status, 1, scenario);
          const log = readFileSync(calls, 'utf8');
          assert.equal(log.includes('db push'), scenario === 'unchanged');
          assert.equal(log.includes('lease check'), scenario !== 'wrong');
        }
      }
    }
    scope.steps.migration_diff.outputs = {};
    assert.equal(
      active(sync),
      false,
      'sync requires successful Git proof outputs'
    );
    assert.equal(
      active(mutation),
      false,
      'project linking requires successful Git proof outputs'
    );
    scope.steps.migration_diff.outputs = outputs;
    scope.steps[sync.id] = {
      outcome: expectsSync ? (failed ? 'failure' : 'success') : 'skipped',
    };
    assert.equal(active(requireSync), manualSync && (refused || failed));
    if (active(requireSync)) {
      const result = spawnSync('bash', ['-c', requireSync.run], {
        encoding: 'utf8',
      });
      assert.equal(result.status, 1);
      assert.match(
        result.stdout,
        /requested AI provider password sync did not succeed/
      );
    }
  });
}

test('a requested sync fails visibly when prerequisites cannot admit a writer', () => {
  const workflow = readWorkflow(workflowName);
  const proof = workflow.jobs['evaluate-prerequisites'].steps.find(
    ({ name }) => name === 'Require prerequisites for requested password sync'
  );
  assert.ok(proof);
  const scope = {
    github: { event_name: 'workflow_dispatch' },
    inputs: { sync_ai_provider_login_passwords: true },
    steps: { evaluate: { outputs: { should_deploy: 'false' } } },
  };
  assert.equal(evaluateExpression(proof.if, scope), true);
  const result = spawnSync('bash', ['-c', proof.run], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /requires an approved production write/);
  scope.steps.evaluate.outputs.should_deploy = 'true';
  assert.equal(evaluateExpression(proof.if, scope), false);
  scope.inputs.list_only = true;
  assert.equal(evaluateExpression(proof.if, scope), true);
});

test('only a protected manual main run may write after readiness', () => {
  const { deploy } = readWorkflow(workflowName).jobs;
  const github = {
    repository: 'tutur3u/platform',
    ref: 'refs/heads/main',
    sha: 'a'.repeat(40),
    event_name: 'workflow_dispatch',
    ref_protected: true,
    run_attempt: 1,
  };
  const admits = (overrides, inputs = {}) =>
    evaluateExpression(deploy.if, {
      github: { ...github, ...overrides },
      inputs: {
        expected_sha: github.sha,
        expected_pending_versions: '["20261206000000"]',
        list_only: false,
        sync_ai_provider_login_passwords: false,
        ...inputs,
      },
      needs: {
        'evaluate-prerequisites': {
          outputs: { trusted_trigger: 'true', should_deploy: 'true' },
        },
      },
    });
  assert.equal(admits({}), true);
  for (const change of [
    { event_name: 'workflow_run' },
    { event_name: 'push' },
    { ref: 'refs/heads/production' },
    { ref_protected: false },
    { run_attempt: 2 },
  ]) {
    assert.equal(admits(change), false);
  }
  for (const input of [
    { expected_sha: 'b'.repeat(40) },
    { expected_pending_versions: '' },
    { list_only: true },
    { sync_ai_provider_login_passwords: true },
  ]) {
    assert.equal(admits({}, input), false);
  }
});

test('the complete Git range and live ledger must both match', (t) => {
  const data = fixture(t);
  const target = data.commit(migration, 'select 1;');
  const listing = [
    'Local | Remote | Time (UTC)',
    '------|--------|-----------',
    '20261205000000 | 20261205000000 | 2026-12-05 00:00:00',
    '20261206000000 | | 2026-12-06 00:00:00',
  ].join('\n');
  const approved = '["20261206000000"]';
  const check = (input, expected = approved, phase = 'before') =>
    spawnSync(
      process.execPath,
      [join(__dirname, 'check-pending-migrations.mjs'), phase],
      {
        cwd: join(data.dir, 'apps/database'),
        input,
        env: {
          PATH: process.env.PATH,
          BASE_SHA: data.base,
          GITHUB_SHA: target,
          EXPECTED_PENDING_VERSIONS: expected,
        },
      }
    ).status;
  assert.equal(check(listing), 0);
  for (const invalid of [
    '',
    '[]',
    '[20261206000000]',
    '["20261206000000","20261206000000"]',
    '["20261205000000","20261206000000"]',
  ]) {
    assert.equal(check(listing, invalid), 1);
  }
  assert.equal(check(listing.replace('| |', '| 20261206000000 |')), 1);
  assert.equal(check(listing.split('\n').slice(0, 3).join('\n')), 1);
  assert.equal(check(listing.replace('| 20261205000000 |', '| |')), 1);
  assert.equal(check(listing + '\ninvalid'), 1);
  assert.equal(check(listing, approved, 'after'), 1);
  const complete = listing.replace('| |', '| 20261206000000 |');
  assert.equal(check(complete, approved, 'after'), 0);
  writeFileSync(join(data.dir, migration), 'select 2;');
  assert.equal(check(listing), 1);
  assert.equal(check(complete, approved, 'after'), 1);
});
