const assert = require('node:assert/strict');
const { spawnSync, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { readAllWorkflows } = require('./workflow-yaml-test-helper');
const {
  evaluateExpression,
  renderTemplate,
} = require('./github-expression-test-helper');
const workflows = readAllWorkflows(undefined, { raw: true });
const workflow = workflows['pr-checks.yaml'];
const { ciFilters } = require('./check-map.js');
const filters = ciFilters();
const converted = [
  'oxc-check.yaml',
  'i18n-check.yaml',
  'docs-seo-check.yaml',
  'check-migrations.yml',
  'check-migration-timestamps.yml',
  'mobile-api-mappings.yaml',
  'ci-admitted.yaml',
];

test('one unfiltered PR entrypoint replaces seven independent PR runs', () => {
  assert.deepEqual(Object.keys(workflow.on), ['pull_request']);
  assert.deepEqual(Object.keys(workflow.on.pull_request), ['types']);
  for (const file of converted) {
    assert.equal(workflows[file].on.pull_request, undefined, file);
    assert.ok(Object.hasOwn(workflows[file].on, 'workflow_call'), file);
  }
  const push = workflows['codex-plugin.yaml'].on.push;
  assert.ok(
    !push ||
      push.branches.every((branch) =>
        ['main', 'production', 'release-please--branches--**'].includes(branch)
      ),
    'codex-plugin.yaml'
  );
});

test('existing check display names remain stable in the consolidated run', () => {
  const expected = {
    'oxc-check.yaml': {
      format: 'Oxfmt Format Check',
      lint: 'Oxlint Lint Check',
    },
    'i18n-validation.yaml': { validate: 'Translation Checks' },
    'ci-admitted.yaml': { admitted: 'CI admitted (ready-for-ci)' },
    'codex-plugin.yaml': { validate: 'Validate Tuturuuu Codex Plugin' },
  };
  for (const [file, jobs] of Object.entries(expected)) {
    for (const [id, name] of Object.entries(jobs))
      assert.equal(workflows[file].jobs[id].name, name);
  }
  assert.equal(
    renderTemplate(workflow.jobs.gate.name, {
      github: { event_name: 'pull_request', event: { action: 'synchronize' } },
    }),
    'Cheap PR Checks'
  );
  assert.equal(workflow.jobs.gate.if, '!cancelled()');
});

const resultSet = (overrides = {}, selected = {}) =>
  Object.fromEntries(
    Object.keys(workflow.jobs)
      .filter((id) => id !== 'gate')
      .map((id) => [
        id,
        {
          result:
            overrides[id] ||
            ([
              'scope',
              'commit-trailers',
              'staging-hosts',
              'blast-radius',
              'admitted',
            ].includes(id)
              ? 'success'
              : 'skipped'),
          outputs:
            id === 'scope'
              ? Object.fromEntries(
                  Object.keys(filters).map((name) => [
                    name,
                    String(selected[name] || false),
                  ])
                )
              : {},
        },
      ])
  );
function gate(results, ready = false) {
  const script = workflow.jobs.gate.steps[0].run
    .replace("node - <<'NODE'\n", '')
    .replace(/\nNODE\s*$/u, '');
  return spawnSync(process.execPath, ['-e', script], {
    encoding: 'utf8',
    env: {
      ...process.env,
      RESULTS: JSON.stringify(results),
      READY: String(ready),
      FULL_RUN: 'true',
      BASE_BRANCH: 'main',
    },
  });
}

test('the always-run gate accepts path skips and rejects failures, cancellation and selected skips', () => {
  assert.equal(gate(resultSet()).status, 0);
  assert.equal(gate(resultSet({}, {}), true).status, 0);
  for (const status of ['failure', 'cancelled', 'skipped']) {
    assert.equal(
      gate(resultSet({ scope: status })).status,
      1,
      `scope ${status}`
    );
    assert.equal(
      gate(resultSet({ admitted: status })).status,
      1,
      `admitted ${status}`
    );
    assert.equal(
      gate(resultSet({ oxc: status }, { oxc: true }), true).status,
      1,
      `selected oxc ${status}`
    );
  }
  assert.equal(
    gate(resultSet({ oxc: 'success' }, { oxc: true }), true).status,
    0
  );
  assert.equal(gate(resultSet({ migrations: 'failure' }, {})).status, 1);
});

test('gated callers stay deferred until ready while script-only checks remain eligible', () => {
  const scope = (ready) => ({
    github: {
      base_ref: 'main',
      event: {
        pull_request: { labels: ready ? [{ name: 'ready-for-ci' }] : [] },
      },
    },
    needs: {
      scope: {
        outputs: Object.fromEntries(
          Object.keys(filters).map((key) => [key, 'true'])
        ),
      },
    },
  });
  for (const name of ['oxc', 'i18n', 'docs']) {
    assert.equal(
      Boolean(evaluateExpression(workflow.jobs[name].if, scope(false))),
      false,
      name
    );
    assert.equal(
      Boolean(evaluateExpression(workflow.jobs[name].if, scope(true))),
      true,
      name
    );
  }
  for (const name of [
    'migration-timestamps',
    'migrations',
    'mobile',
    'plugin',
    'desktop-news',
  ])
    assert.equal(
      Boolean(evaluateExpression(workflow.jobs[name].if, scope(false))),
      true,
      name
    );
  assert.equal(workflow.jobs.admitted.if, undefined);
});

test('a scope error or timeout runs the selected suite and a false output still skips', () => {
  const withScope = (
    result,
    outputs,
    { ready = true, base = 'main' } = {}
  ) => ({
    github: {
      base_ref: base,
      event: {
        pull_request: { labels: ready ? [{ name: 'ready-for-ci' }] : [] },
      },
    },
    needs: { scope: { result, outputs } },
  });
  for (const name of [
    'oxc',
    'i18n',
    'docs',
    'migration-timestamps',
    'migrations',
    'mobile',
    'plugin',
    'desktop-news',
  ]) {
    assert.match(workflow.jobs[name].if, /^always\(\) && !cancelled\(\) && /u);
    assert.equal(
      Boolean(
        evaluateExpression(workflow.jobs[name].if, withScope('failure', {}))
      ),
      true,
      name
    );
    assert.equal(
      Boolean(
        evaluateExpression(workflow.jobs[name].if, withScope('cancelled', {}))
      ),
      true,
      name
    );
    assert.equal(
      Boolean(
        evaluateExpression(workflow.jobs[name].if, withScope('skipped', {}))
      ),
      false,
      name
    );
  }
  assert.equal(
    Boolean(
      evaluateExpression(
        workflow.jobs.oxc.if,
        withScope('success', { oxc: 'false' })
      )
    ),
    false
  );
  assert.equal(
    Boolean(
      evaluateExpression(
        workflow.jobs.oxc.if,
        withScope('success', { oxc: 'true' })
      )
    ),
    true
  );
  assert.equal(
    Boolean(
      evaluateExpression(
        workflow.jobs.oxc.if,
        withScope('failure', {}, { ready: false })
      )
    ),
    false
  );
  assert.equal(
    Boolean(
      evaluateExpression(
        workflow.jobs.mobile.if,
        withScope('failure', {}, { base: 'production' })
      )
    ),
    false
  );
});

test('a missing path-filter output selects the check and the string false does not', () => {
  for (const name of [
    'oxc',
    'i18n',
    'docs',
    'migrations',
    'mobile',
    'plugin',
    'desktop-news',
  ]) {
    const expression = workflow.jobs.scope.outputs[name];
    assert.equal(evaluateExpression(expression, { steps: {} }), 'true', name);
    assert.equal(
      evaluateExpression(expression, {
        steps: { paths: { outputs: { [name]: 'false' } } },
      }),
      'false',
      name
    );
    assert.equal(
      evaluateExpression(expression, {
        steps: { paths: { outputs: { [name]: 'true' } } },
      }),
      'true',
      name
    );
  }
  for (const step of workflow.jobs.scope.steps)
    assert.equal(step['continue-on-error'], true);
  const paths = workflow.jobs.scope.steps.find((step) => step.id === 'paths');
  assert.equal(paths.with.token, undefined);
});

test('security scope remains always on for every security-relevant path without readiness', () => {
  const security = workflows['security-checks.yaml'];
  assert.equal(security.on.pull_request, null);
  assert.equal(security.jobs.scope.if, undefined);
  assert.equal(security.jobs.scope.needs, undefined);
  assert.ok(!JSON.stringify(security).includes('ready-for-ci'));
  for (const file of [
    '.github/workflows/pr-checks.yaml',
    'packages/auth/src/session.ts',
    'supabase/migrations/change.sql',
    'apps/database/supabase/migrations/change.sql',
    'apps/web/src/app/api/auth/route.ts',
    'apps/pay/src/app/api/payment/route.ts',
    'scripts/ci/pr-checks.test.js',
  ]) {
    // No workflow-level path filter or gate can remove any of these events.
    assert.equal(Object.keys(security.on.pull_request || {}).length, 0, file);
  }
  const checkouts = security.jobs.scope.steps.filter((step) =>
    step.uses?.startsWith('actions/checkout@')
  );
  assert.ok(
    checkouts.some((step) => JSON.stringify(step).includes('sparse-checkout'))
  );
});

test('all new third-party actions are immutable and callees cannot cancel their parent', () => {
  assert.match(
    workflow.jobs.scope.steps.find((step) => step.id === 'paths').uses,
    /^dorny\/paths-filter@[a-f0-9]{40}$/u
  );
  const context = {
    github: {
      workflow: workflow.name,
      event_name: 'pull_request',
      ref: 'refs/pull/42/merge',
      run_attempt: 1,
      event: {
        pull_request: { number: 42, labels: [{ name: 'ready-for-ci' }] },
      },
    },
  };
  const parent = renderTemplate(workflow.concurrency.group, context);
  const groups = [
    'i18n-check.yaml',
    'docs-seo-check.yaml',
    'check-migrations.yml',
    'check-migration-timestamps.yml',
    'mobile-api-mappings.yaml',
    'codex-plugin.yaml',
    'ci-admitted.yaml',
  ].map((file) => renderTemplate(workflows[file].concurrency.group, context));
  assert.equal(new Set([parent, ...groups]).size, groups.length + 1);
  // Oxc's parent never cancels, and a called run takes its own group, so it
  // can neither cancel nor replace the caller or another PR run.
  const oxc = workflows['oxc-check.yaml'].concurrency;
  assert.equal(oxc['cancel-in-progress'], false);
  const called = (run_id) =>
    renderTemplate(oxc.group, {
      github: {
        ...context.github,
        sha: 'a'.repeat(40),
        run_id,
        workflow_ref: `tutur3u/platform/.github/workflows/pr-checks.yaml@refs/pull/42/merge`,
      },
    });
  assert.equal([parent, ...groups].includes(called(7)), false);
  assert.notEqual(called(7), called(8));
});

test('the inventory records all baseline PR entrypoints and the required-check mapping', () => {
  const fs = require('node:fs');
  const inventory = fs.readFileSync(
    path.resolve(__dirname, '../../.github/pr-ci-inventory.md'),
    'utf8'
  );
  assert.equal((inventory.match(/<code>pull_request:/gu) || []).length, 63);
  for (const file of converted)
    assert.ok(inventory.includes(`\`${file}\``), file);
  assert.match(
    inventory,
    /Required status checks are empty in all four repository rulesets/u
  );
  assert.match(
    inventory,
    /legacy main-branch required-status endpoint returned 404/u
  );
});

test('Security Checks bytes outside main concurrency match the pinned workflow', () => {
  // Includes the authenticated supplier accepted at 5e4bfbc4 / SOURCE 5817616989
  // and the merge_group wiring accepted at 97f3a0a4 / SOURCE 5910482582.
  const { createHash } = require('node:crypto');
  const { readFileSync } = require('node:fs');
  const bytes = readFileSync(
    path.resolve(__dirname, '../../.github/workflows/security-checks.yaml'),
    'utf8'
  )
    .replace(/^  group: .+$/m, (group) =>
      group.replace("github.ref == 'refs/heads/main' || ", '')
    )
    .replace(/^  cancel-in-progress: .+$/m, (cancel) =>
      cancel.replace("github.ref != 'refs/heads/main' && ", '')
    );
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    '112e7e0897e60f8c08b15fc5a516ebad80ac2891a08948a60348efda6736ad11'
  );
});

test('the news check of the Mac app reads the description without a shell', () => {
  const job = workflow.jobs['desktop-news'];
  assert.deepEqual(job.permissions, {
    contents: 'read',
    'pull-requests': 'read',
  });
  assert.equal(job.steps[0].with['persist-credentials'], false);
  assert.deepEqual(job.steps[0].with['sparse-checkout'].trim().split('\n'), [
    '/scripts/ci/desktop-news-check.mjs',
  ]);
  const step = job.steps.at(-1);
  assert.equal(step.run, 'node scripts/ci/desktop-news-check.mjs');
  assert.deepEqual(Object.keys(step.env), ['GH_TOKEN', 'PR']);
  assert.doesNotMatch(
    JSON.stringify(job),
    /pull_request\.(?:body|title|head)/u
  );
  for (const [status, expected] of [
    ['success', 0],
    ['failure', 1],
    ['skipped', 1],
  ])
    assert.equal(
      gate(resultSet({ 'desktop-news': status }, { 'desktop-news': true }))
        .status,
      expected,
      status
    );
});

test('the commit trailer check runs on every full PR run and fails the aggregate', () => {
  const job = workflow.jobs['commit-trailers'];
  assert.equal(job.name, 'Check commit trailers');
  assert.equal(
    job.if,
    "github.event_name != 'pull_request' || (github.event.action != 'labeled' && github.event.action != 'unlabeled') || github.event.label.name == 'ready-for-ci'"
  );
  assert.deepEqual(job.permissions, {
    contents: 'read',
    'pull-requests': 'read',
  });
  assert.equal(job.steps[0].with['persist-credentials'], false);
  assert.equal(job.steps[0].with['fetch-depth'], 1);
  assert.deepEqual(job.steps[0].with['sparse-checkout'].trim().split('\n'), [
    '/scripts/ci/commit-trailer-check.js',
    '/scripts/ci/commit-types.js',
  ]);
  assert.match(job.steps.at(-1).run, /commit-trailer-check\.js/u);
  assert.match(job.steps.at(-1).run, /set -euo pipefail/u);
  assert.ok(workflow.jobs.gate.needs.includes('commit-trailers'));
  for (const status of ['failure', 'cancelled', 'skipped'])
    assert.equal(
      gate(resultSet({ 'commit-trailers': status })).status,
      1,
      `commit-trailers ${status}`
    );
});

test('the staging host guard runs on every full PR run and fails the aggregate', () => {
  const job = workflow.jobs['staging-hosts'];
  assert.equal(
    job.if,
    "github.event_name != 'pull_request' || (github.event.action != 'labeled' && github.event.action != 'unlabeled') || github.event.label.name == 'ready-for-ci'"
  );
  assert.deepEqual(job.permissions, { contents: 'read' });
  assert.match(job.steps[0].uses, /^actions\/checkout@[a-f0-9]{40}$/u);
  assert.equal(job.steps[0].with['persist-credentials'], false);
  assert.equal(job.steps.at(-1).run, 'node scripts/check-staging-hosts.js');
  assert.ok(workflow.jobs.gate.needs.includes('staging-hosts'));
  for (const status of ['failure', 'cancelled', 'skipped'])
    assert.equal(
      gate(resultSet({ 'staging-hosts': status })).status,
      1,
      `staging-hosts ${status}`
    );
});

test('the blast-radius lock runs on every full PR run and fails the aggregate', () => {
  const job = workflow.jobs['blast-radius'];
  assert.equal(job.name, 'Pull request blast radius');
  assert.equal(
    job.if,
    "github.event_name != 'pull_request' || (github.event.action != 'labeled' && github.event.action != 'unlabeled') || github.event.label.name == 'ready-for-ci'"
  );
  assert.deepEqual(job.permissions, { contents: 'read' });
  assert.equal(job.steps[0].with['persist-credentials'], false);
  assert.match(job.steps.at(-1).run, /pr-blast-radius\.test\.mjs/u);
  assert.ok(workflow.jobs.gate.needs.includes('blast-radius'));
  for (const status of ['failure', 'cancelled', 'skipped'])
    assert.equal(
      gate(resultSet({ 'blast-radius': status })).status,
      1,
      `blast-radius ${status}`
    );
});

test('the blast-radius sparse checkout can run its test', (t) => {
  const patterns = workflow.jobs['blast-radius'].steps[0].with[
    'sparse-checkout'
  ]
    .trim()
    .split('\n')
    .map((line) => line.trim());
  for (const file of [
    '/scripts/ci/ci-plan.mjs',
    '/scripts/ci/ci-plan-catalog.json',
  ])
    assert.ok(patterns.includes(file), file);
  const root = path.resolve(__dirname, '../..');
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-blast-sparse-'));
  t.after(() => fs.rmSync(temporary, { recursive: true, force: true }));
  for (const pattern of patterns) {
    const relative = pattern.replace(/^\//u, '');
    const source = path.join(root, relative);
    const destination = path.join(temporary, relative);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.cpSync(source, destination, { recursive: true });
  }
  execFileSync(
    process.execPath,
    ['--test', 'scripts/ci/pr-blast-radius.test.mjs'],
    { cwd: temporary, encoding: 'utf8', timeout: 120000, stdio: 'pipe' }
  );
});

test('read-only checks retain their file inputs and Git history requirements', () => {
  const migrations = '/apps/database/supabase/migrations/';
  const script = '/scripts/check-migration-timestamps.js';
  const expected = [
    [
      workflow.jobs['feature-flag-lifecycle'],
      [
        '/packages/feature-flags/scripts/check-lifecycle.mjs',
        '/packages/feature-flags/src/*.mjs',
        '/config/feature-flag-catalog.json',
      ],
      1,
    ],
    [
      workflows['check-migrations.yml'].jobs['check-migrations'],
      [script, migrations],
      0,
    ],
    [
      workflows['check-migration-timestamps.yml'].jobs['check-timestamps'],
      [script, migrations],
      1,
    ],
  ];
  for (const [job, paths, depth] of expected) {
    const checkout = job.steps.find((step) =>
      step.uses?.startsWith('actions/checkout@')
    );
    assert.equal(checkout.with?.['sparse-checkout-cone-mode'], false);
    assert.deepEqual(
      checkout.with['sparse-checkout'].trim().split('\n'),
      paths
    );
    assert.equal(checkout.with['fetch-depth'] ?? 1, depth);
  }
  // The host scanner reads files across the tree, including new source files.
  assert.equal(
    workflow.jobs['staging-hosts'].steps[0].with['sparse-checkout'],
    undefined
  );
});
