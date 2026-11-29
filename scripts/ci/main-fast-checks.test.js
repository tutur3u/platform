const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const { readAllWorkflows } = require('./workflow-yaml-test-helper');

const workflows = readAllWorkflows(undefined, { raw: true });
const workflow = workflows['main-fast-checks.yaml'];

const consolidated = [
  'codex-plugin.yaml',
  'docs-seo-check.yaml',
  'i18n-check.yaml',
  'mobile-api-mappings.yaml',
];

test('main-fast-checks consolidates four branch push entrypoints into one', () => {
  assert.ok(workflow, 'main-fast-checks.yaml must exist');
  assert.deepEqual(Object.keys(workflow.on).sort(), [
    'push',
    'workflow_dispatch',
  ]);
  assert.deepEqual(workflow.on.push.branches, ['main', 'production']);
  for (const file of consolidated) {
    assert.equal(workflows[file].on.push, undefined, file);
    assert.ok(Object.hasOwn(workflows[file].on, 'workflow_call'), file);
    assert.ok(Object.hasOwn(workflows[file].on, 'workflow_dispatch'), file);
  }
});

test('main-fast-checks uses pinned paths-filter with full history and fail-open gate', () => {
  const checkout = workflow.jobs.scope.steps[0];
  assert.equal(checkout.with['fetch-depth'], 0);
  assert.equal(checkout.with.filter, 'blob:none');
  const pathsStep = workflow.jobs.scope.steps.find((s) => s.id === 'paths');
  assert.match(pathsStep.uses, /^dorny\/paths-filter@[a-f0-9]{40}$/u);
  assert.equal(pathsStep.with.base, '${{ steps.main_base.outputs.base }}');
  assert.match(pathsStep.if, /steps\.main_base\.outputs\.base != ''/u);
  const deletions = workflow.jobs.scope.steps.find((s) =>
    s.run?.includes('check-docs-deletions.js')
  );
  assert.equal(deletions.env.BASE_SHA, pathsStep.with.base);
  assert.match(deletions.run, /--range "\$BASE_SHA\.\.\$GITHUB_SHA"/u);
  assert.match(deletions.run, /exit 1/u);

  const script = workflow.jobs.gate.steps[0].run
    .replace("node - <<'NODE'\n", '')
    .replace(/\nNODE\s*$/u, '');

  const runGate = (results, ref = 'refs/heads/main') =>
    spawnSync(process.execPath, ['-e', script], {
      encoding: 'utf8',
      env: { ...process.env, RESULTS: JSON.stringify(results), REF_NAME: ref },
    });

  // Unselected checks skipped cleanly on docs-only/unrelated push -> passes.
  const skipped = runGate({
    scope: {
      result: 'success',
      outputs: {
        i18n: 'false',
        docs: 'false',
        plugin: 'false',
        mobile: 'false',
        migrations: 'false',
      },
    },
    i18n: { result: 'skipped' },
    docs: { result: 'skipped' },
    plugin: { result: 'skipped' },
    mobile: { result: 'skipped' },
    'migration-timestamps': { result: 'skipped' },
  });
  assert.equal(skipped.status, 0, skipped.stderr);

  // Scope failure fails open: skipped check must fail the gate.
  const scopeFailed = runGate({
    scope: { result: 'failure', outputs: {} },
    i18n: { result: 'skipped' },
    docs: { result: 'success' },
    plugin: { result: 'success' },
    mobile: { result: 'success' },
    'migration-timestamps': { result: 'success' },
  });
  assert.equal(scopeFailed.status, 1);
});

test('required-account-mfa-contract push paths mirror pull_request paths', () => {
  const mfa = workflows['required-account-mfa-contract.yaml'];
  assert.deepEqual(mfa.on.push.paths, mfa.on.pull_request.paths);
  assert.ok(Object.hasOwn(mfa.on, 'workflow_dispatch'));
});
