const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const {
  fixture,
  workflow,
  productionSha,
  stagingSha,
  workflowSha,
  stepScript,
} = require('./fixtures/production-migration-target-fixture.cjs');

const resolveStep = 'Resolve immutable production migration target';
const evaluateStep = 'Evaluate prerequisite status';

const mainTip = { CURRENT_SHA: stagingSha, MAIN_SHA: stagingSha };

test('staging completion on the main tip targets that exact commit', (t) => {
  const setup = fixture(t, mainTip);
  assert.equal(setup.run(resolveStep).status, 0);
  assert.equal(setup.output(), `target_sha=${stagingSha}\n`);
  assert.match(setup.requests(), /git\/ref\/heads\/main\n$/);
  assert.doesNotMatch(setup.requests(), /heads\/production/);
});

// Main advances faster than staging completes: a staging-verified ancestor of
// the tip stays the target while the migrations tree is unchanged at the tip.
const advancedMain = { CURRENT_SHA: workflowSha, MAIN_SHA: workflowSha };

test('a staging-verified ancestor with unchanged migrations stays the target', (t) => {
  const setup = fixture(t, advancedMain);
  const result = setup.run(resolveStep);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(setup.output(), `target_sha=${stagingSha}\n`);
  assert.match(result.stdout, /with an identical migrations tree/);
  assert.equal(
    setup.requests(),
    [
      'repos/example/platform/git/ref/heads/main',
      `repos/example/platform/compare/${stagingSha}...${workflowSha}`,
      `repos/example/platform/contents/apps/database/supabase?ref=${stagingSha}`,
      `repos/example/platform/contents/apps/database/supabase?ref=${workflowSha}`,
      '',
    ].join('\n')
  );
});

test('the run commit alone never moves the target off the staged main tip', (t) => {
  const setup = fixture(t, { ...mainTip, CURRENT_SHA: workflowSha });
  assert.equal(setup.run(resolveStep).status, 0);
  assert.equal(setup.output(), `target_sha=${stagingSha}\n`);
  assert.doesNotMatch(setup.requests(), /compare|contents/);
});

for (const [label, overrides, notice] of [
  [
    'migrations changed on main since staging',
    { FIXTURE_TIP_TREE: 'f'.repeat(40) },
    /migrations changed on main since staging-verified/,
  ],
  ...['behind', 'diverged'].map((status) => [
    `main tip compare status ${status}`,
    { FIXTURE_COMPARE_STATUS: status },
    /does not descend from staging-verified/,
  ]),
]) {
  test(`superseded staging completion defers to the newer push: ${label}`, (t) => {
    const setup = fixture(t, { ...advancedMain, ...overrides });
    const result = setup.run(resolveStep);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(setup.output(), 'target_sha=\n');
    assert.match(result.stdout, notice);
  });
}

for (const [label, overrides] of [
  ['compare request fails', { FIXTURE_COMPARE_FAILURE: 'true' }],
  ['compare status is empty', { FIXTURE_COMPARE_STATUS: '' }],
  ['compare status is unknown', { FIXTURE_COMPARE_STATUS: 'unexpected' }],
  [
    'compare reports distinct commits identical',
    { FIXTURE_COMPARE_STATUS: 'identical' },
  ],
  ['staged migrations tree read fails', { FIXTURE_TREE_FAILURE: stagingSha }],
  ['tip migrations tree read fails', { FIXTURE_TREE_FAILURE: workflowSha }],
  ['tip migrations tree is empty', { FIXTURE_TIP_TREE: '' }],
]) {
  test(`unreadable ancestry or migrations tree fails closed: ${label}`, (t) => {
    const setup = fixture(t, { ...advancedMain, ...overrides });
    assert.notEqual(setup.run(resolveStep).status, 0);
    assert.equal(setup.output(), '');
  });
}

const mainEvaluation = { EVENT_NAME: 'workflow_run' };

test('main evaluation requires pending SQL and staging evidence only', (t) => {
  const setup = fixture(t, mainEvaluation);
  const result = setup.run(evaluateStep, { TARGET_SHA: productionSha });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(setup.output(), 'main_source=true\nshould_deploy=true\n');
  const requests = setup.requests();
  assert.match(
    requests,
    new RegExp(`^GUARD ${workflowSha}\\.\\.${productionSha}\n`)
  );
  assert.match(
    requests,
    /FETCH \/repos\/example\/platform\/deployments\?environment=supabase-staging&sha=aaaa/
  );
  assert.doesNotMatch(requests, /vercel-production|cloudflare-production-web/);
  assert.doesNotMatch(requests, /FETCH_FIXTURE_UNEXPECTED/);
});

for (const overrides of [
  { DATABASE_AFFECTED: 'false' },
  { GUARD_HAS_MIGRATIONS: 'false' },
]) {
  test(`main evaluation without pending SQL stays idle: ${JSON.stringify(overrides)}`, (t) => {
    const setup = fixture(t, { ...mainEvaluation, ...overrides });
    const result = setup.run(evaluateStep, { TARGET_SHA: productionSha });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(setup.output(), 'should_deploy=false\n');
    assert.doesNotMatch(setup.requests(), /FETCH /);
  });
}

for (const overrides of [
  { GUARD_EXIT: '1' },
  { STAGING_RESULT: 'failure' },
  { STAGING_SHA: stagingSha },
]) {
  test(`main evaluation refuses without admissible SQL and staging evidence: ${JSON.stringify(overrides)}`, (t) => {
    const setup = fixture(t, { ...mainEvaluation, ...overrides });
    const result = setup.run(evaluateStep, { TARGET_SHA: productionSha });
    assert.notEqual(result.status, 0);
    assert.doesNotMatch(setup.output(), /should_deploy=true/);
    if (overrides.GUARD_EXIT) assert.doesNotMatch(setup.requests(), /FETCH /);
    else assert.match(result.stderr, /STAGING_PROVENANCE_DENIED/);
  });
}

for (const [label, overrides, target] of [
  [
    'manual main pins dispatch commit',
    {
      EVENT_NAME: 'workflow_dispatch',
      EXPECTED_SHA: productionSha,
      EXPECTED_PENDING_VERSIONS: '["20261206000000"]',
    },
    productionSha,
  ],
  [
    'planner on production never selects a target',
    {
      TRIGGER_WORKFLOW: 'Production Deployment Planner',
      TRIGGER_BRANCH: 'production',
    },
    '',
  ],
  [
    'planner from main stays prohibited',
    { TRIGGER_WORKFLOW: 'Production Deployment Planner' },
    '',
  ],
  [
    'failed staging does not re-evaluate',
    { TRIGGER_CONCLUSION: 'failure' },
    '',
  ],
  [
    'staging from another branch stays prohibited',
    { TRIGGER_BRANCH: 'other' },
    '',
  ],
  [
    'unknown workflow stays prohibited',
    { TRIGGER_WORKFLOW: 'Other workflow' },
    '',
  ],
]) {
  test(label, (t) => {
    const setup = fixture(t, overrides);
    assert.equal(setup.run(resolveStep).status, 0);
    assert.equal(setup.output(), `target_sha=${target}\n`);
    assert.equal(setup.requests(), '');
  });
}

for (const overrides of [
  { MAIN_SHA: '' },
  { MAIN_SHA: 'short' },
  { MAIN_TYPE: 'tag' },
  { API_FAILURE: 'true' },
]) {
  test(`untrusted main resolution fails closed: ${JSON.stringify(overrides)}`, (t) => {
    const setup = fixture(t, { ...mainTip, ...overrides });
    assert.notEqual(setup.run(resolveStep).status, 0);
    assert.equal(setup.output(), '');
  });
}

for (const overrides of [
  { STAGING_RESULT: 'failure' },
  { STAGING_RESULT: 'skipped' },
  { STAGING_STATUS: 'in_progress' },
  { MARKER_STATE: 'failure' },
  { MARKER_STATE: 'failure', OLD_SUCCESS: 'true' },
  { MARKER_PAYLOAD: 'empty' },
  { MARKER_PAYLOAD: 'retired-vercel' },
  { MARKER_PAYLOAD: 'wrong-sha' },
  { DATABASE_AFFECTED: 'false' },
  { PLANNER_RESULT: 'failure' },
  { PLANNER_SHA: stagingSha },
  { PLANNER_BRANCH: 'main' },
  { STAGING_SHA: stagingSha },
  { STAGING_BRANCH: 'production' },
  { MARKER_SHA: stagingSha },
]) {
  test(`current production prerequisites remain required: ${JSON.stringify(overrides)}`, (t) => {
    const setup = fixture(t, overrides);
    const result = setup.run(evaluateStep, { TARGET_SHA: productionSha });
    const stagingRejected = Object.keys(overrides).some((key) =>
      key.startsWith('STAGING_')
    );
    if (stagingRejected) {
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /STAGING_PROVENANCE_DENIED/);
      assert.equal(setup.output(), '');
      assert.doesNotMatch(setup.requests(), /FETCH_FIXTURE_UNEXPECTED/);
      const fetches = setup
        .requests()
        .split('\n')
        .filter((line) => line.startsWith('FETCH '));
      assert.equal(fetches.length, overrides.STAGING_SHA ? 3 : 4);
      assert.match(
        fetches.at(-1),
        overrides.STAGING_SHA ? /deployments\?/ : /actions\/runs\/201$/
      );
    } else {
      assert.equal(result.status, 0);
      assert.equal(setup.output(), 'should_deploy=false\n');
      assert.doesNotMatch(setup.requests(), /FETCH /);
    }
    assert.doesNotMatch(setup.output(), /should_deploy=true/);
  });
}

test('resolved immutable target precedes checkout and pending-range configuration', () => {
  const resolve = workflow.indexOf(`      - name: ${resolveStep}`);
  const checkout = workflow.indexOf('Check out trusted prerequisite tooling');
  const diff = workflow.indexOf(
    '      - name: Compute pending migration changes'
  );
  const config = workflow.indexOf(
    '      - name: Check migration configuration'
  );
  assert.ok(resolve < checkout && checkout < diff && diff < config);
  assert.match(workflow, /--head-sha "\$TARGET_SHA" --ref-name production/);
  assert.match(
    workflow,
    /target_sha: \$\{\{ steps\.resolve_target\.outputs\.target_sha \}\}/
  );
  assert.doesNotMatch(stepScript(evaluateStep), /TARGET_SHA=""/);
  assert.match(workflow, /cancel-in-progress: false/);
});

// An input nobody filled in has its default, the empty text.
const defaults = { unrecorded_version: '' };

function expressionValue(expression, github, inputs = defaults) {
  // These actual workflow expressions use the shared JS/GHA boolean/string
  // operators and format(), so synthetic events exercise their admission values.
  return vm.runInNewContext(
    expression,
    {
      github,
      inputs,
      format: (pattern, value) => pattern.replace('{0}', String(value)),
    },
    { timeout: 100 }
  );
}

function requiredExpression(pattern, description) {
  const match = workflow.match(pattern);
  assert.ok(match, `Missing ${description}; expected ${pattern}`);
  return match[1];
}

const concurrencyExpression = requiredExpression(
  / {2}group: \$\{\{ (.*) \}\}/,
  'top-level migration concurrency expression'
);
const admissionExpression = requiredExpression(
  /name: Evaluate production prerequisites\n {4}if: \$\{\{ (.*) \}\}/,
  'evaluate-prerequisites admission expression'
);

for (const conclusion of [
  'failure',
  'cancelled',
  'timed_out',
  'skipped',
  'neutral',
  null,
]) {
  test(`ignored ${conclusion} callback cannot replace a pending migration`, () => {
    const event = {
      event_name: 'workflow_run',
      run_id: 41,
      event: { workflow_run: { conclusion } },
    };
    assert.equal(expressionValue(admissionExpression, event), false);
    assert.equal(
      expressionValue(concurrencyExpression, event),
      'supabase-production-migration-ignored-41'
    );
    assert.equal(
      expressionValue(concurrencyExpression, { ...event, run_id: 42 }),
      'supabase-production-migration-ignored-42'
    );
  });
}

for (const [label, event] of [
  [
    'manual main',
    {
      event_name: 'workflow_dispatch',
      ref: 'refs/heads/main',
      event: {},
    },
  ],
  [
    'main staging',
    {
      event_name: 'workflow_run',
      repository: 'example/platform',
      event: {
        workflow_run: {
          conclusion: 'success',
          name: 'Supabase Staging Migration',
          head_branch: 'main',
          event: 'workflow_run',
          head_repository: { full_name: 'example/platform' },
        },
      },
    },
  ],
]) {
  test(`eligible ${label} migration retains the global serialized group`, () => {
    const context = { ...event, run_id: 43 };
    assert.equal(expressionValue(admissionExpression, context), true);
    assert.equal(
      expressionValue(concurrencyExpression, context),
      'supabase-production-migration'
    );
    assert.match(workflow, /cancel-in-progress: false/);
  });
}

test('a comparison with an unrecorded version starts no migration', () => {
  const manual = {
    event_name: 'workflow_dispatch',
    ref: 'refs/heads/main',
    event: {},
  };
  const inputs = { unrecorded_version: '20261229100044' };
  assert.equal(expressionValue(admissionExpression, manual, inputs), false);
  assert.equal(
    expressionValue(concurrencyExpression, manual, inputs),
    'supabase-production-migration'
  );
});

for (const [label, event] of [
  [
    'staging on production',
    {
      event_name: 'workflow_run',
      repository: 'example/platform',
      event: {
        workflow_run: {
          conclusion: 'success',
          name: 'Supabase Staging Migration',
          head_branch: 'production',
          event: 'workflow_run',
          head_repository: { full_name: 'example/platform' },
        },
      },
    },
  ],
  [
    'production planner',
    {
      event_name: 'workflow_run',
      repository: 'example/platform',
      event: {
        workflow_run: {
          conclusion: 'success',
          name: 'Production Deployment Planner',
          head_branch: 'production',
          event: 'push',
          head_repository: { full_name: 'example/platform' },
        },
      },
    },
  ],
  [
    'planner on main',
    {
      event_name: 'workflow_run',
      repository: 'example/platform',
      event: {
        workflow_run: {
          conclusion: 'success',
          name: 'Production Deployment Planner',
          head_branch: 'main',
          event: 'push',
          head_repository: { full_name: 'example/platform' },
        },
      },
    },
  ],
  [
    'unexpected successful workflow',
    {
      event_name: 'workflow_run',
      repository: 'example/platform',
      event: {
        workflow_run: {
          conclusion: 'success',
          name: 'Other workflow',
          head_branch: 'production',
          event: 'push',
          head_repository: { full_name: 'example/platform' },
        },
      },
    },
  ],
  [
    'fork planner named after the producer',
    {
      event_name: 'workflow_run',
      repository: 'example/platform',
      event: {
        workflow_run: {
          conclusion: 'success',
          name: 'Production Deployment Planner',
          head_branch: 'production',
          event: 'pull_request',
          head_repository: { full_name: 'attacker/platform' },
        },
      },
    },
  ],
  [
    'fork head repository planner',
    {
      event_name: 'workflow_run',
      repository: 'example/platform',
      event: {
        workflow_run: {
          conclusion: 'success',
          name: 'Production Deployment Planner',
          head_branch: 'production',
          event: 'push',
          head_repository: { full_name: 'attacker/platform' },
        },
      },
    },
  ],
  [
    'same-repository pull request planner',
    {
      event_name: 'workflow_run',
      repository: 'example/platform',
      event: {
        workflow_run: {
          conclusion: 'success',
          name: 'Production Deployment Planner',
          head_branch: 'production',
          event: 'pull_request',
          head_repository: { full_name: 'example/platform' },
        },
      },
    },
  ],
  [
    'fork staging named after the producer',
    {
      event_name: 'workflow_run',
      repository: 'example/platform',
      event: {
        workflow_run: {
          conclusion: 'success',
          name: 'Supabase Staging Migration',
          head_branch: 'main',
          event: 'pull_request',
          head_repository: { full_name: 'attacker/platform' },
        },
      },
    },
  ],
  [
    'fork head repository staging',
    {
      event_name: 'workflow_run',
      repository: 'example/platform',
      event: {
        workflow_run: {
          conclusion: 'success',
          name: 'Supabase Staging Migration',
          head_branch: 'main',
          event: 'workflow_run',
          head_repository: { full_name: 'attacker/platform' },
        },
      },
    },
  ],
  [
    'same-repository pull request staging',
    {
      event_name: 'workflow_run',
      repository: 'example/platform',
      event: {
        workflow_run: {
          conclusion: 'success',
          name: 'Supabase Staging Migration',
          head_branch: 'main',
          event: 'pull_request',
          head_repository: { full_name: 'example/platform' },
        },
      },
    },
  ],
  [
    'manual production',
    {
      event_name: 'workflow_dispatch',
      ref: 'refs/heads/production',
      event: {},
    },
  ],
  [
    'manual tag named production',
    { event_name: 'workflow_dispatch', ref: 'refs/tags/production', event: {} },
  ],
]) {
  test(`ineligible ${label} cannot displace a legitimate pending migration`, () => {
    const context = { ...event, run_id: 47 };
    assert.equal(expressionValue(admissionExpression, context), false);
    assert.equal(
      expressionValue(concurrencyExpression, context),
      'supabase-production-migration-ignored-47'
    );
  });
}

for (const [target, wrapper] of [
  ['old', 'old'],
  ['new', 'old'],
  ['old', 'new'],
  ['unknown', 'new'],
  ['new', 'unknown'],
  ['unknown', 'unknown'],
]) {
  test(`producer contract target=${target} wrapper=${wrapper}`, (t) => {
    const setup = fixture(t, {
      TARGET_CONTRACT: target,
      WRAPPER_CONTRACT: wrapper,
    });
    const result = setup.run(evaluateStep, { TARGET_SHA: productionSha });
    const denied = [target, wrapper].includes('unknown') || wrapper === 'new';
    assert.equal(result.status === 0, !denied);
    assert.equal(
      setup.output(),
      denied
        ? ''
        : 'planner_run_id=701\nplanner_run_attempt=1\nrecovery_allowed=false\nshould_deploy=true\n'
    );
    assert.doesNotMatch(setup.requests(), /FETCH_FIXTURE_UNEXPECTED/);
    if (denied) assert.match(result.stderr, /STAGING_PROVENANCE_DENIED/);
    else
      assert.equal(
        setup
          .requests()
          .split('\n')
          .filter((line) => line.startsWith('FETCH ')).length,
        target === wrapper ? 16 : 17
      );
  });
}

test('staging config and admission execute on app-only checkouts without helpers', (t) => {
  const source = fs.readFileSync(
    path.resolve(__dirname, '../../.github/workflows/supabase-staging.yaml'),
    'utf8'
  );
  const config = stepScript('Check migration configuration', source);
  const evaluate = stepScript('Evaluate staging prerequisites', source);
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'staging-config-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  for (const value of ['true', 'false', 'undefined', '"true"']) {
    const output = path.join(directory, 'output');
    fs.writeFileSync(output, '');
    fs.writeFileSync(
      path.join(directory, 'tuturuuu.ci.ts'),
      `export const ci = { 'supabase-staging.yaml': ${value} };`
    );
    const env = {
      ...process.env,
      GITHUB_OUTPUT: output,
      PATH: `${path.dirname(process.execPath)}${path.delimiter}${process.env.PATH}`,
    };
    const result = spawnSync('bash', ['-c', config], {
      cwd: directory,
      env,
      encoding: 'utf8',
    });
    assert.equal(result.status === 0, ['true', 'false'].includes(value));
    assert.equal(
      fs.readFileSync(output, 'utf8'),
      ['true', 'false'].includes(value) ? `should_run=${value}\n` : ''
    );
    if (result.status !== 0) continue;
    for (const [event, conclusion] of [
      ['push', ''],
      ['workflow_run', 'success'],
      ['workflow_run', 'failure'],
      ['workflow_dispatch', ''],
    ]) {
      fs.writeFileSync(output, '');
      const admission = spawnSync('bash', ['-c', evaluate], {
        env: {
          ...env,
          STAGING_ENABLED: value,
          EVENT_NAME: event,
          TRIGGER_CONCLUSION: conclusion,
        },
        encoding: 'utf8',
      });
      assert.equal(admission.status, 0);
      assert.equal(
        fs.readFileSync(output, 'utf8'),
        `should_deploy=${value === 'true' && ['workflow_dispatch', 'push'].includes(event)}\n`
      );
    }
  }
});

for (const changes of [
  { EXPECTED_SHA: '' },
  { EXPECTED_SHA: stagingSha },
  { CURRENT_REF_NAME: 'production' },
  { EXPECTED_PENDING_VERSIONS: '' },
  { SYNC_REQUESTED: 'true' },
]) {
  test(`manual dispatch rejects ${JSON.stringify(changes)}`, (t) => {
    const setup = fixture(t, {
      EVENT_NAME: 'workflow_dispatch',
      CURRENT_REF_NAME: 'main',
      EXPECTED_SHA: productionSha,
      EXPECTED_PENDING_VERSIONS: '["20261206000000"]',
      ...changes,
    });
    assert.notEqual(setup.run(resolveStep).status, 0);
  });
}

test('manual main requires the same SQL and staging proof', (t) => {
  const setup = fixture(t, {
    EVENT_NAME: 'workflow_dispatch',
    CURRENT_REF_NAME: 'main',
  });
  const result = setup.run(evaluateStep, { TARGET_SHA: productionSha });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(setup.output(), 'main_source=true\nshould_deploy=true\n');
  assert.match(setup.requests(), /^GUARD /);
  assert.match(setup.requests(), /environment=supabase-staging/);
});
