const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { isDocumentation, requiresCode } = require('./test-docs-only-gate');
const { readWorkflow } = require('./workflow-yaml-test-helper');
const { evaluateExpression } = require('./github-expression-test-helper');
const { runWorkflowGate } = require('./workflow-gate-test-helper');

const docs = [
  'README.md',
  'AGENTS.md',
  'apps/docs/platform/overview.mdx',
  'apps/docs/build/development-tools/oxc-cloudflare-adoption.mdx',
  'docs/guide.mdx',
  'apps/docs/page.mdx',
  'plugins/tuturuuu/skills/example/SKILL.md',
];
const code = [
  'apps/web/src/help.md',
  'packages/ui/README.md',
  'apps/docs/docs.json',
  'apps/docs/generator.js',
  'apps/docs/logo.svg',
  '.github/workflows/turbo-unit-tests.yaml',
  'bun.lock',
  'package.json',
  'turbo.json',
  'tsconfig.json',
  'apps/web/src/widget.test.ts',
  'scripts/ci/test-docs-only-gate.js',
  'unknown',
  'docs/UPPERCASE.MD',
];

test('documentation paths may skip shards but still require root script tests', () => {
  for (const file of docs) assert.equal(isDocumentation(file), true, file);
  for (const file of code) assert.equal(isDocumentation(file), false, file);
});

test('complete PR diff handles mixed changes, renames, deletes and base advancement', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'test-docs-gate-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  const write = (file, value = file) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), value);
  };
  git('init', '-q');
  git('config', 'user.name', 'CI Fixture');
  git('config', 'user.email', 'fixture@example.test');
  write('apps/web/source.js');
  write('README.md');
  git('add', '.');
  git('commit', '-qm', 'fixture');
  const base = git('rev-parse', 'HEAD');
  const commit = () => {
    git('add', '-A');
    git('commit', '-qm', 'change');
    return git('rev-parse', 'HEAD');
  };
  const needsCode = (head, baseSha = base) =>
    requiresCode({
      root,
      eventName: 'pull_request',
      event: { pull_request: { base: { sha: baseSha }, head: { sha: head } } },
    });
  assert.equal(needsCode(base), true, 'empty range retains validation');
  write('apps/docs/one.mdx');
  const docsHead = commit();
  assert.equal(needsCode(docsHead), false);
  git('checkout', '-qb', 'base-advance', base);
  write('apps/web/unrelated.js');
  const advancedBase = commit();
  assert.equal(
    needsCode(docsHead, advancedBase),
    false,
    'base-only code is outside PR diff'
  );
  git('checkout', '--detach', docsHead);
  for (const file of code) {
    write(file);
    const head = commit();
    assert.equal(needsCode(head, docsHead), true, file);
    git('checkout', '--detach', docsHead);
  }
  git('mv', 'apps/web/source.js', 'apps/docs/moved.md');
  assert.equal(needsCode(commit()), true, 'rename cannot hide removed source');
  git('checkout', '--detach', docsHead);
  git('rm', 'apps/web/source.js');
  assert.equal(needsCode(commit()), true, 'deleted source retains tests');
  git('checkout', '--detach', docsHead);
  git('rm', 'README.md');
  assert.equal(needsCode(commit()), false, 'deleted prose is docs-only');
  assert.equal(
    needsCode('a'.repeat(40)),
    true,
    'unavailable commit retains tests'
  );
});

test('pushes, malformed events, missing history and unreadable payloads retain tests', (t) => {
  for (const eventName of ['push', 'workflow_dispatch', undefined]) {
    assert.equal(requiresCode({ eventName, event: {} }), true);
  }
  for (const event of [
    {},
    { pull_request: { base: { sha: '--bad' }, head: { sha: 'a'.repeat(40) } } },
  ]) {
    assert.equal(requiresCode({ eventName: 'pull_request', event }), true);
  }
  const output = path.join(os.tmpdir(), `docs-gate-output-${process.pid}`);
  t.after(() => fs.rmSync(output, { force: true }));
  const result = spawnSync(
    process.execPath,
    [path.join(__dirname, 'test-docs-only-gate.js')],
    {
      env: {
        ...process.env,
        GITHUB_EVENT_NAME: 'pull_request',
        GITHUB_EVENT_PATH: '/missing/event.json',
        GITHUB_OUTPUT: output,
      },
    }
  );
  assert.equal(result.status, 0);
  assert.equal(fs.readFileSync(output, 'utf8'), 'code=true\n');
});

const workflow = readWorkflow('turbo-unit-tests.yaml', { raw: true });
const scope = (codeOutput, results = {}) => ({
  github: {
    event_name: 'pull_request',
    event: { pull_request: { labels: [{ name: 'ready-for-ci' }] } },
  },
  needs: {
    changes: { result: 'success', outputs: { code: codeOutput } },
    'check-ci': {
      result: 'success',
      outputs: { should_run: 'true', run_checks: 'true' },
    },
    'coverage-check-ci': {
      result: 'success',
      outputs: { should_run: 'true', run_checks: 'true' },
    },
    // PR events run the PR shard variant; the push/dispatch variant is skipped.
    'test-shards': { result: 'skipped' },
    'test-shards-pr': {
      result: codeOutput === 'false' ? 'skipped' : 'success',
    },
    ...results,
  },
  cancelled: () => false,
});

test('root script tests run for every admitted diff and their failures reach the unit summary', () => {
  const root = workflow.jobs['root-script-tests'];
  const shards = workflow.jobs['root-script-shards'];
  assert.deepEqual(shards.needs, ['check-ci']);
  assert.deepEqual(root.needs, ['check-ci', 'root-script-shards']);
  assert.equal(root.name, 'Root script tests (24)');
  const summary = workflow.jobs.build;
  assert.ok(summary.needs.includes('root-script-tests'));
  const required = summary.steps.find((step) => step.env?.ROOT_SCRIPT_RESULT);
  assert.equal(
    required.if,
    undefined,
    'root script success is always required'
  );
  for (const codeOutput of ['false', 'true', '', 'garbage']) {
    for (const job of [shards, root]) {
      const admitted = scope(codeOutput);
      assert.equal(evaluateExpression(job.if, admitted), true, codeOutput);
      admitted.github.event.pull_request.labels = [];
      assert.equal(evaluateExpression(job.if, admitted), false, codeOutput);
      admitted.github.event_name = 'push';
      assert.equal(evaluateExpression(job.if, admitted), true, codeOutput);
      admitted.needs['check-ci'].outputs.run_checks = 'false';
      assert.equal(evaluateExpression(job.if, admitted), false);
    }
  }
  assert.equal(
    spawnSync('bash', ['-e', '-c', required.run], {
      env: { ...process.env, ROOT_SCRIPT_RESULT: 'success' },
    }).status,
    0
  );
  for (const state of ['failure', 'cancelled', 'skipped', '']) {
    assert.notEqual(
      spawnSync('bash', ['-e', '-c', required.run], {
        env: { ...process.env, ROOT_SCRIPT_RESULT: state },
      }).status,
      0,
      state
    );
  }
});

test('heavy jobs skip docs-only PRs while code, admission and summary contexts stay intact', () => {
  assert.equal(workflow.on.pull_request.paths, undefined);
  assert.equal(workflow.on.pull_request['paths-ignore'], undefined);
  assert.deepEqual(workflow.on.push.branches, [
    'main',
    'release-please--branches--**',
    'land/**',
  ]);
  for (const id of ['test-shards-pr', 'coverage-upload']) {
    const job = workflow.jobs[id];
    assert.ok(job.needs.includes('changes'));
    assert.equal(evaluateExpression(job.if, scope('false')), false, id);
    assert.equal(evaluateExpression(job.if, scope('true')), true, id);
    const unadmitted = scope('true');
    unadmitted.github.event.pull_request.labels = [];
    assert.equal(evaluateExpression(job.if, unadmitted), false, id);
  }
  const pushShards = workflow.jobs['test-shards'];
  assert.ok(pushShards.needs.includes('changes'));
  for (const [code, expected] of [
    ['false', false],
    ['true', true],
  ]) {
    const push = scope(code);
    push.github.event_name = 'push';
    assert.equal(evaluateExpression(pushShards.if, push), expected, code);
  }
  for (const [id, name] of [
    ['build', 'Unit Tests (24)'],
    ['coverage-result', 'Run tests and collect coverage'],
  ]) {
    const job = workflow.jobs[id];
    assert.equal(job.name, name);
    assert.ok(job.needs.includes('changes'));
    assert.equal(evaluateExpression(job.if, scope('false')), true, id);
    const noop = job.steps.find((step) =>
      step.name.startsWith('Documentation-only')
    );
    assert.equal(evaluateExpression(noop.if, scope('false')), true);
    assert.equal(evaluateExpression(noop.if, scope('true')), false);
    assert.equal(
      evaluateExpression(noop.env.TEST_RESULT, scope('false')),
      'skipped'
    );
    for (const variant of ['test-shards', 'test-shards-pr']) {
      assert.equal(
        evaluateExpression(
          noop.env.TEST_RESULT,
          scope('false', { [variant]: { result: 'success' } })
        ),
        'invalid'
      );
    }
    const required = job.steps.find(
      (step) =>
        step.env?.TEST_RESULT && !step.name.startsWith('Documentation-only')
    );
    assert.equal(evaluateExpression(required.if, scope('false')), false);
    assert.equal(evaluateExpression(required.if, scope('true')), true);
    const env = {
      ...process.env,
      UNIT_PARTS: JSON.stringify(
        Object.fromEntries(
          Array.from({ length: 6 }, (_, i) => [`shard${i}`, 'passed'])
        )
      ),
      TEST_RESULT: 'success',
      ROOT_SCRIPT_RESULT: 'success',
      UPLOAD_RESULT: 'success',
      RUST_QUALIFICATION_REQUIRED: 'false',
    };
    assert.equal(
      spawnSync('bash', ['-e', '-c', required.run], { env }).status,
      0
    );
    for (const key of id === 'build'
      ? ['TEST_RESULT']
      : ['TEST_RESULT', 'UPLOAD_RESULT']) {
      for (const state of ['failure', 'cancelled', 'skipped', '']) {
        assert.notEqual(
          spawnSync('bash', ['-e', '-c', required.run], {
            env: { ...env, [key]: state },
          }).status,
          0
        );
      }
    }
    const classification = job.steps.find((step) => step.env?.CHANGES_RESULT);
    for (const [result, code] of [
      ['failure', ''],
      ['success', ''],
      ['success', 'garbage'],
    ]) {
      assert.notEqual(
        spawnSync('bash', ['-e', '-c', classification.run], {
          env: { ...env, CHANGES_RESULT: result, CODE: code },
        }).status,
        0
      );
    }
    assert.equal(
      spawnSync('bash', ['-e', '-c', classification.run], {
        env: { ...env, CHANGES_RESULT: 'success', CODE: 'false' },
      }).status,
      0
    );
  }
});

test('complete summaries accept only proven docs skips and always require fresh root success', () => {
  for (const id of ['build', 'coverage-result']) {
    const job = workflow.jobs[id];
    const good = {
      CHANGES_RESULT: 'success',
      CODE: 'false',
      ROOT_SCRIPT_RESULT: 'success',
      TEST_RESULT: 'skipped',
      UPLOAD_RESULT: 'skipped',
      RUST_QUALIFICATION_REQUIRED: 'false',
    };
    assert.equal(runWorkflowGate(job, good).status, 0, id);
    for (const result of ['failure', 'cancelled', 'skipped', '']) {
      assert.notEqual(
        runWorkflowGate(job, { ...good, CHANGES_RESULT: result }).status,
        0
      );
      if (id === 'build') {
        assert.notEqual(
          runWorkflowGate(job, { ...good, ROOT_SCRIPT_RESULT: result }).status,
          0
        );
      }
    }
    for (const code of ['true', '', 'garbage']) {
      assert.notEqual(runWorkflowGate(job, { ...good, CODE: code }).status, 0);
    }
    for (const key of id === 'build'
      ? ['TEST_RESULT']
      : ['TEST_RESULT', 'UPLOAD_RESULT']) {
      for (const result of ['success', 'failure', 'cancelled', '']) {
        assert.notEqual(
          runWorkflowGate(job, { ...good, [key]: result }).status,
          0
        );
      }
    }
  }
});

test('root script ratchets receive complete parent history', () => {
  const checkout = workflow.jobs['root-script-shards'].steps.find((step) =>
    step.uses?.startsWith('actions/checkout@')
  );
  assert.equal(checkout.with['fetch-depth'], 0);
});

test('the hosted root gate requires four matching successful receipts', () => {
  const shards = workflow.jobs['root-script-shards'];
  assert.equal(shards.name, 'Root script shard');
  assert.deepEqual(shards.strategy.matrix, { shard: [0, 1, 2, 3] });
  assert.equal(shards.strategy['fail-fast'], false);
  assert.equal(shards.strategy['max-parallel'], 4);
  assert.equal(shards['runs-on'], 'ubuntu-latest');
  assert.deepEqual(shards.permissions, { contents: 'read' });
  const suite = shards.steps.find((step) => step.id === 'suite');
  assert.equal(suite.name, 'Run root script shard');
  assert.equal(suite.env.SHARD, '${{ matrix.shard }}');
  assert.equal(suite.run, 'node scripts/run-script-tests.js --shard="$SHARD"');
  const gate = workflow.jobs['root-script-tests'].steps[0];
  assert.equal(gate.env.RESULT, '${{ needs.root-script-shards.result }}');
  const digest = 'a'.repeat(64);
  const env = { RESULT: 'success' };
  for (const n of shards.strategy.matrix.shard) {
    assert.equal(
      shards.outputs[`shard${n}`],
      `\${{ steps.suite.outputs.shard${n} }}`
    );
    assert.equal(
      gate.env[`S${n}`],
      `\${{ needs.root-script-shards.outputs.shard${n} }}`
    );
    env[`S${n}`] = `${n}-${digest}`;
  }
  const run = (extra) =>
    spawnSync('bash', ['-c', gate.run], { env: { ...env, ...extra } }).status;
  assert.equal(run({}), 0);
  for (const RESULT of ['failure', 'cancelled', 'skipped', '']) {
    assert.notEqual(run({ RESULT }), 0);
  }
  for (const n of shards.strategy.matrix.shard) {
    for (const value of [
      '',
      'bad',
      `${n}-${'b'.repeat(64)}`,
      `${(n + 1) % 4}-${digest}`,
    ]) {
      assert.notEqual(run({ [`S${n}`]: value }), 0);
    }
  }
});
