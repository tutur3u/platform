// supabase-production.yaml re-evaluates when either prerequisite finishes: the
// staging migration or the Cloudflare Web production marker. The Web marker
// is a trigger only. The main path keeps exactly its requirements (staging
// marker, tip/tree rule, SQL guard), and the planner path keeps its Web marker
// requirement.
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
} = require('./fixtures/production-migration-target-fixture.cjs');
const {
  completion,
  headSha,
  repository,
  repositoryId,
  runGate,
  triggerStep,
} = require('./workflow-run-trust-test-helper');
const { readWorkflow } = require('./workflow-yaml-test-helper');

const STAGING = 'Supabase Staging Migration';
const WEB = 'Cloudflare Web Production Marker';
const WEB_WORKFLOW_ID = 425950365;
const resolveStep = 'Resolve immutable production migration target';
const evaluateStep = 'Evaluate prerequisite status';

function expression(pattern) {
  const match = workflow.match(pattern);
  assert.ok(match, `missing ${pattern}`);
  return match[1];
}
const groupExpression = expression(/ {2}group: \$\{\{ (.*) \}\}/u);
const admissionExpression = expression(
  /name: Evaluate production prerequisites\n {4}if: \$\{\{ (.*) \}\}/u
);
const value = (source, github) =>
  vm.runInNewContext(
    source,
    { github, format: (pattern, arg) => pattern.replace('{0}', String(arg)) },
    { timeout: 100 }
  );

const webCompletion = (overrides = {}) => ({
  event_name: 'workflow_run',
  repository: 'example/platform',
  run_id: 51,
  event: {
    workflow_run: {
      conclusion: 'success',
      name: WEB,
      head_branch: 'main',
      event: 'workflow_dispatch',
      head_repository: { full_name: 'example/platform' },
      ...overrides,
    },
  },
});
const stagingCompletion = webCompletion({ name: STAGING, event: 'push' });

test('both prerequisites trigger the workflow on main only', () => {
  const trigger = readWorkflow('supabase-production.yaml').on.workflow_run;
  assert.deepEqual(trigger.workflows, [STAGING, WEB]);
  assert.deepEqual(trigger.branches, ['main']);
  assert.deepEqual(trigger.types, ['completed']);
});

test('a Web marker completion joins the one serialized migration queue', () => {
  for (const github of [webCompletion(), stagingCompletion]) {
    assert.equal(value(admissionExpression, github), true);
    assert.equal(
      value(groupExpression, github),
      'supabase-production-migration'
    );
  }
  const top = workflow.slice(workflow.indexOf('\nconcurrency:'));
  assert.match(
    top,
    /^\nconcurrency:\n {2}group: .*\n {2}cancel-in-progress: false\n {2}queue: max\n/u
  );
});

for (const [label, overrides] of [
  ['on production', { head_branch: 'production' }],
  ['on a feature branch', { head_branch: 'feature' }],
  ['from a push', { event: 'push' }],
  ['from a pull request', { event: 'pull_request' }],
  ['that failed', { conclusion: 'failure' }],
  ['that was cancelled', { conclusion: 'cancelled' }],
  ['from a fork', { head_repository: { full_name: 'attacker/platform' } }],
]) {
  test(`a Web marker completion ${label} is ignored`, () => {
    const github = webCompletion(overrides);
    assert.equal(value(admissionExpression, github), false);
    assert.equal(
      value(groupExpression, github),
      'supabase-production-migration-ignored-51'
    );
  });
}

const trustStep = triggerStep(
  readWorkflow('supabase-production.yaml').jobs['evaluate-prerequisites']
);
const trusted = (overrides = {}) =>
  completion(WEB, 'main', {
    conclusion: 'success',
    event: 'workflow_dispatch',
    head_repository: { full_name: repository, id: repositoryId },
    path: '.github/workflows/web-cloudflare-production.yaml',
    workflow_id: WEB_WORKFLOW_ID,
    ...overrides,
  });
const gate = (github) =>
  runGate(trustStep, github, {
    compare: { [`refs/heads/main...${headSha}`]: 'behind' },
  });

test('the trust step admits the pinned Web marker producer', () => {
  const run = gate(trusted());
  assert.ok(run.ok, run.stdout + run.stderr);
  assert.deepEqual(run.outputs, {
    branch: 'main',
    head_sha: headSha,
    trusted: 'true',
  });
});

for (const [label, overrides] of [
  ['another workflow ID', { workflow_id: WEB_WORKFLOW_ID + 1 }],
  ['another path', { path: '.github/workflows/web-marker-copy.yaml' }],
  ['a production ref', { head_branch: 'production' }],
  ['a case variant of main', { head_branch: 'Main' }],
  ['a push event', { event: 'push' }],
  ['a failure', { conclusion: 'failure' }],
  ['a fork head', { head_repository: { full_name: 'x/platform', id: 9 } }],
]) {
  test(`the trust step refuses a Web marker completion with ${label}`, () => {
    assert.equal(gate(trusted(overrides)).ok, false);
  });
}

const rawStep = (name) => {
  const start = workflow.indexOf(`      - name: ${name}\n`);
  assert.ok(start >= 0, name);
  const end = workflow.indexOf('\n      - name:', start + 1);
  return workflow.slice(start, end);
};

const mainTip = { CURRENT_SHA: stagingSha, MAIN_SHA: stagingSha };
const advanced = { CURRENT_SHA: workflowSha, MAIN_SHA: workflowSha };

for (const [label, overrides, target] of [
  ['on the main tip', mainTip, stagingSha],
  ['behind main with the same migrations', advanced, stagingSha],
  [
    'behind main with changed migrations',
    { ...advanced, FIXTURE_TIP_TREE: 'f'.repeat(40) },
    '',
  ],
  [
    'no longer on main',
    { ...advanced, FIXTURE_COMPARE_STATUS: 'diverged' },
    '',
  ],
]) {
  test(`either trigger resolves the same target ${label}`, (t) => {
    const outputs = [STAGING, WEB].map((name) => {
      const setup = fixture(t, { ...overrides, TRIGGER_WORKFLOW: name });
      const result = setup.run(resolveStep);
      assert.equal(result.status, 0, result.stderr);
      return setup.output();
    });
    assert.equal(outputs[0], `target_sha=${target}\n`);
    assert.equal(outputs[1], outputs[0]);
  });
}

test('evaluation never reads which prerequisite triggered it', () => {
  const script = rawStep(evaluateStep);
  assert.doesNotMatch(script, /TRIGGER_WORKFLOW|workflow_run\.name/u);
  assert.doesNotMatch(script, new RegExp(WEB, 'u'));
});

test('a missing staging marker refuses whichever marker arrived last', (t) => {
  for (const name of [STAGING, WEB]) {
    const setup = fixture(t, {
      EVENT_NAME: 'workflow_run',
      TRIGGER_WORKFLOW: name,
      STAGING_SHA: stagingSha,
    });
    const result = setup.run(evaluateStep, { TARGET_SHA: productionSha });
    assert.notEqual(result.status, 0, name);
    assert.match(result.stderr, /STAGING_PROVENANCE_DENIED/u);
    assert.doesNotMatch(setup.output(), /should_deploy=true/u);
  }
});

// The main path keeps exactly today's requirements. Dropping any of them,
// or adding the Web marker to it, fails here.

test('the main path requirement set is unchanged', (t) => {
  const evaluate = rawStep(evaluateStep);
  const main = evaluate.slice(
    evaluate.indexOf('elif [ "$EVENT_NAME" = "workflow_run" ]; then'),
    evaluate.indexOf(
      '          else\n            echo "Checking production deployment planner status..."'
    )
  );
  assert.match(main, /production-migration-sql-guard\.mjs/u);
  assert.match(main, /has_migrations=/u);
  assert.match(main, /ELIGIBLE=main/u);
  assert.doesNotMatch(main, /cloudflare-production-web|deployment-marker/u);
  assert.match(
    evaluate,
    /if \[ -n "\$ELIGIBLE" \]; then\n\s+node scripts\/ci\/verify-staging-migration-marker\.mjs\n\s+SHOULD_DEPLOY=true/u
  );
  assert.match(evaluate, /environment=cloudflare-production-web/u);
  assert.match(evaluate, /ELIGIBLE=planner/u);

  const resolve = rawStep(resolveStep);
  assert.match(resolve, /git\/ref\/heads\/main/u);
  assert.match(resolve, /compare\/\$TRIGGER_SHA\.\.\.\$MAIN_TIP/u);
  assert.match(resolve, /TRIGGER_TREE" != "\$TIP_TREE"/u);

  const deploy = readWorkflow('supabase-production.yaml').jobs.deploy;
  assert.equal(deploy.environment, 'supabase-production-migrations');
  const steps = deploy.steps.map(({ name }) => name);
  for (const name of [
    'Refuse destructive or edited migration SQL',
    'Require the target to stay current on main',
    'Require the production migration base to be unchanged',
    'Check the deployment coordinator lease',
  ]) {
    assert.ok(steps.includes(name), name);
  }

  // And the fixture agrees: a main evaluation never reads a Web marker.
  const setup = fixture(t, {
    EVENT_NAME: 'workflow_run',
    TRIGGER_WORKFLOW: WEB,
  });
  const result = setup.run(evaluateStep, { TARGET_SHA: productionSha });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(setup.output(), 'main_source=true\nshould_deploy=true\n');
  assert.doesNotMatch(setup.requests(), /cloudflare-production-web/u);
});

// Both triggers for one SHA queue in the same group and evaluate the same
// pending range. The first run to deploy moves the production marker; the
// second run's fence then refuses, so the range is pushed once.
const FENCE = '- name: Require the production migration base to be unchanged';
function fenceScript() {
  const lines = workflow.slice(workflow.indexOf(FENCE)).split('\n');
  const runLine = lines.findIndex((line) => /^\s+run: \|$/u.test(line));
  const body = [];
  for (const line of lines.slice(runLine + 1)) {
    if (line.trim() !== '' && !line.startsWith(' '.repeat(10))) break;
    body.push(line.slice(10));
  }
  return body.join('\n');
}

for (const order of [
  [WEB, STAGING],
  [STAGING, WEB],
]) {
  test(`two triggers racing for one SHA push the range once: ${order.join(' then ')}`, (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'web-trigger-race-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const marker = path.join(dir, 'production-marker');
    fs.writeFileSync(marker, workflowSha);
    // Stands in for resolve-changed-files.ts: reports the current marker.
    fs.writeFileSync(
      path.join(dir, 'node'),
      `#!/usr/bin/env bash\nprintf 'base_sha=%s\\nhead_sha=%s\\n' "$(cat "$MARKER")" "$TARGET_SHA" >> "$GITHUB_OUTPUT"\n`
    );
    fs.chmodSync(path.join(dir, 'node'), 0o755);

    const pushes = [];
    // The queue runs them one after the other, in either order.
    for (const name of order) {
      const setup = fixture(t, {
        EVENT_NAME: 'workflow_run',
        TRIGGER_WORKFLOW: name,
      });
      const evaluation = setup.run(evaluateStep, { TARGET_SHA: productionSha });
      assert.equal(evaluation.status, 0, evaluation.stderr);
      assert.match(setup.output(), /should_deploy=true/u);
      const fence = spawnSync('bash', ['-c', fenceScript()], {
        encoding: 'utf8',
        env: {
          BASE_SHA: workflowSha,
          MARKER: marker,
          PATH: `${dir}:${process.env.PATH}`,
          RUNNER_TEMP: dir,
          TARGET_SHA: productionSha,
        },
      });
      if (fence.status === 0) {
        pushes.push(name);
        fs.writeFileSync(marker, productionSha);
      } else {
        assert.match(fence.stdout, /Do not replay/u);
      }
    }
    assert.deepEqual(pushes, [order[0]]);
  });
}
