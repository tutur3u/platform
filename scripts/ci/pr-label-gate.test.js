const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const {
  evaluateExpression,
  renderTemplate,
} = require('./github-expression-test-helper');
const {
  DESKTOP_DIAGNOSTICS,
  ADMISSION_PR_WORKFLOWS,
  REUSABLE_GATED_WORKFLOWS,
  ALWAYS_ON_PR_WORKFLOWS,
  HEAVY_PR_WORKFLOWS,
  PAUSED_PR_WORKFLOWS,
  PR_LABEL_GATE,
  protectedTriggerDigest,
  PUSH_TO_PR,
  READY_LABEL,
  UNADMITTED_GROUP_SUFFIX,
  withoutPrLabelGate,
} = require('./pr-label-gate');
const {
  readAllWorkflows,
  workflowsDir,
} = require('./workflow-yaml-test-helper');

const workflows = readAllWorkflows(undefined, { raw: true });
// Only the permissionless result reporter runs before admission. Without the
// label its plan is skipped and the required check must report failure.
function isQueueVerdict(file, id) {
  return (
    id === 'queue-verdict' &&
    ['turbo-unit-tests.yaml', 'type-check.yaml'].includes(file)
  );
}

const PAUSED_JOB = /^(\$\{\{ )?false( \}\})?$/u;
// Trigger digests on origin/main when the gate landed. Update a digest only
// with a reviewed push, schedule or manual trigger change.
// 4122fb86 dropped cf-wrangler-publication path filters from coordination and
// devbox-control workflows; app sources and cf parity paths are unchanged.
// The fifteen satellite Cloudflare workflows carry no packages/vercel path
// filter; their other trigger inputs are unchanged.
// Test and Types require unfiltered landing pushes, including mobile and docs.
// Report-only E2E workflows do not run on main pushes and schedule off-peak.
// Mastermind gains release/source_sha dispatch inputs for main releases.
// Worlds gains release/source_sha dispatch inputs for main releases and
// watches its release pin and the main-dispatch admission script.
const PROTECTED_TRIGGERS = {
  'docs-app-cloudflare.yaml': '1cc96032e78f36a5',
  'rewise-cloudflare.yaml': 'dcf35ec256ec440b',
  // git-cloudflare.yaml accepts workflow_call for the serving-workers publisher.
  'git-cloudflare.yaml': '1205de66b3d7765c',
  // external-cloudflare.yaml accepts workflow_call and builds production on main.
  'external-cloudflare.yaml': '08fdfd21ab9b7040',
  'ai-cloudflare.yaml': 'd0c778175155574e',
  'api-cloudflare.yaml': '2610097053ef1dfd',
  'api-worker.yaml': '058d68d5d261d527',
  'app-builds-affected.yaml': '2795999b156f99b2',
  'apps-cloudflare.yaml': '257f752668dce766',
  'oxc-check.yaml': '6c39e758f15186ed',
  'calendar-cloudflare.yaml': 'e3e096233a6e8a60',
  'calendar-generation-contract.yaml': '0a3cc2c97958f5cd',
  'cms-cloudflare.yaml': '71315cfd789e4150',
  // cms-renderer-cloudflare.yaml accepts workflow_call and watches its artifact sealer.
  'cms-renderer-cloudflare.yaml': '0d0f697172a8305d',
  'colab-cloudflare.yaml': '411499efe9d2f3b2',
  'connected-mail-accounts-contract.yaml': '00f2b7ae20f86fe8',
  'contacts-cloudflare.yaml': 'b03cea743647b52d',
  'contacts-start-candidate.yaml': '0a3cc2c97958f5cd',
  'coordination-cloudflare.yaml': '2954ead7657fc735',
  'creator-identity-contract.yaml': '0a3cc2c97958f5cd',
  'desktop-app-tests.yaml': '44136fa355b3678a',
  'desktop-canary-rehearsal.yaml': '44136fa355b3678a',
  // Push paths include packages/edufest-ops; other protected trigger fields stay fixed.
  'cron-control-cloudflare.yaml': 'ca58363e3f7ebf84',
  // Emergency recovery names the released commit separately from the run.
  'deploy-coordinator-cloudflare.yaml': 'b81b18482f33c3d6',
  'desktop-beta.yaml': '895c7f304c8900a7',
  'devbox-control-cloudflare.yaml': '4abd0fecf963090f',
  'discord-python-ci.yml': 'df10679b45d420bb',
  'docs-seo-check.yaml': '3a4d66edbee91618',
  'e2e-fixture-smoke-report-only.yaml': '140c0684b23f5a09',
  'e2e-framework-report-only.yaml': 'f440ddf0eef5a02f',
  'external-internal-packages.yaml': '4d532cf88497bbd2',
  'external-project-page-versions-contract.yaml': '0a3cc2c97958f5cd',
  'external-project-storage-analytics-contract.yaml': '758af92233652dc0',
  'fee-lock-database-contract.yaml': '0a3cc2c97958f5cd',
  // Finance also watches its owning input-cache action; other trigger fields stay fixed.
  'finance-cloudflare.yaml': 'a3040abd943a2f59',
  'forms-cloudflare.yaml': '0e554fe52a0af9c8',
  'gateway-cloudflare.yaml': '115ed9d5a84c7391',
  'i18n-check.yaml': '3a4d66edbee91618',
  'i18n-validation.yaml': '0e213b7461f16751',
  'inventory-cloudflare.yaml': 'bfed38cfa78d596b',
  'inventory-offline-contract.yaml': '0a3cc2c97958f5cd',
  'lettin-cloudflare.yaml': 'f68bf0dc758d1992',
  'mail-calendar-tasks-builds.yaml': 'bce0b212329cf7d9',
  'mail-cloudflare.yaml': 'dd965acde3d1fd0a',
  'mail-profile-runtime-contract.yaml': '44136fa355b3678a',
  'mastermind-cloudflare.yaml': 'b77e6a8a0d895a20',
  'meet-cloudflare.yaml': '8d6bfc721f550ffa',
  'mobile-build-android.yaml': 'ef27f9c72cee2485',
  'mobile-build-ios.yaml': 'f11831b2fbd770c6',
  'mobile-build-linux.yaml': '7469a02578f1c4c3',
  'mobile-build-macos.yaml': '360889713c92f10c',
  'mobile-build-windows.yaml': '50b2111122ed301c',
  'mobile-e2e-framework-report-only.yaml': '6450a2a03439c251',
  // Mobile push and PR paths include the Bun inputs for realtime parity.
  'mobile.yaml': 'dfb0b568ae9f5a22',
  'nova-cloudflare.yaml': '5e9ce3c6b686961b',
  'ops-hub-cloudflare.yaml': '0a3cc2c97958f5cd',
  'parley-cloudflare.yaml': '72a5ccbff67a48ee',
  'pay-cloudflare.yaml': '2e3d39db101a32a8',
  'periodic-report-delivery-contract.yaml': '7c41532e2d9cad7d',
  'playground-cloudflare.yaml': '7c22fc6d616e6d01',
  'playground-runtime-acceptance.yaml': '0a3cc2c97958f5cd',
  'programming-database-contract.yaml': '0a3cc2c97958f5cd',
  'public-schema-guard.yaml': '458f3398aa597255',
  'report-review-receipts-contract.yaml': '2b93d183da0f2b45',
  'required-account-mfa-contract.yaml': 'c074d6e10496eb3a',
  'roadmap-cloudflare.yaml': '1fc57e40e73eed75',
  'sdk-package-qualification.yaml': '0a3cc2c97958f5cd',
  'security-egress-contract.yaml': '0a3cc2c97958f5cd',
  'shortener-cloudflare.yaml': '91506e88fa4e6dd8',
  'sso-persistence-contract.yaml': 'e425d36f4b872e91',
  'status-api-cloudflare.yaml': '4bdf044f41e1c76f',
  'storefront-cloudflare.yaml': '6ebe647c0642378a',
  'supabase-baseline.yaml': '250c69616e721b65',
  'task-board-database-contract.yaml': '0a3cc2c97958f5cd',
  'time-tracker-control-contract.yaml': 'b8b188cbb8f93a09',
  'tools-cloudflare.yaml': '0aa3bb23bcef775a',
  'topic-delivery-foundation-contract.yaml': 'e9fa1c6376113b55',
  'track-cloudflare.yaml': 'cb20237cc8c40cf7',
  'tsrs-shadow.yaml': '0b7a9bf95294a1fd',
  'turbo-cache-cloudflare.yaml': '68a12787010633bf',
  'turbo-unit-tests.yaml': '47acd08d33c6cf4c',
  'tutoring-absence-credit-contract.yaml': 'dcdf021ce274732c',
  'tutoring-teacher-hours-contract.yaml': '6353ff19338132f6',
  'type-check.yaml': '47acd08d33c6cf4c',
  'web-start-candidate.yaml': '0a3cc2c97958f5cd',
  'workspace-permission-scope-contract.yaml': '0a3cc2c97958f5cd',
  'workspace-resource-grants-contract.yaml': '01150c4f60054e64',
  'worlds-browser-fixture.yaml': '44136fa355b3678a',
  'worlds-cloudflare.yaml': '4e117a1b623bd326',
  'chat-cloudflare.yaml': 'faba2bbf82ebc297',
  'drive-cloudflare-artifact.yaml': '0a3cc2c97958f5cd',
  'hive-cloudflare.yaml': 'f9998285a28d2e39',
  'infrastructure-cloudflare.yaml': 'd95a9dfc1ca804ed',
  'learn-cloudflare.yaml': '2fdf149abff044ee',
  'lms-cloudflare.yaml': 'b9ba68aec8c08d78',
  'research-cloudflare.yaml': '99b3a33969ab3f06',
  'marketing-cloudflare.yaml': '975602b8f7271cbc',
  'mind-cloudflare.yaml': '72e9629135c6a13c',
  'teach-cloudflare.yaml': 'b37341dc49021b0b',
  'whiteboards-cloudflare.yaml': 'f3ba815e26c0262d',
  'wiki-cloudflare.yaml': '36d2e4306cec5f38',
  'slides-cloudflare.yaml': '4c87843749f4886b',
  'sheets-cloudflare.yaml': '75b6fa03ee523488',
  'workspace-cloudflare.yaml': '9708b26510aea8f6',
};

// The seal helper, receipt parser and account preflight gate every publish.
const PUBLICATION_INPUTS = [
  'scripts/ci/cf-build-output-tree.mjs',
  'scripts/ci/cf-publication-command.mjs',
  'scripts/ci/cf-build-output-account.mjs',
];
const EXTRA_PROTECTED_INPUTS = {
  'ai-cloudflare.yaml': ['scripts/ci/ai-cutover-smoke.mjs'],
  'api-cloudflare.yaml': PUBLICATION_INPUTS,
  // The registry check must run for a Web API handler pushed straight to
  // main, which the pull-request trigger never sees.
  'api-worker.yaml': ['apps/web/src/app/api/**'],
  'cms-cloudflare.yaml': ['scripts/ci/cms-cutover-smoke.mjs'],
  'colab-cloudflare.yaml': [
    ...PUBLICATION_INPUTS,
    'scripts/ci/cf-dry-worker.mjs',
  ],
  'contacts-cloudflare.yaml': ['scripts/ci/contacts-native-artifact.test.py'],
  'coordination-cloudflare.yaml': PUBLICATION_INPUTS,
  'cron-control-cloudflare.yaml': PUBLICATION_INPUTS,
  'deploy-coordinator-cloudflare.yaml': [
    ...PUBLICATION_INPUTS,
    'scripts/ci/control-worker-version.mjs',
    'scripts/ci/coordinator-source.mjs',
  ],
  'devbox-control-cloudflare.yaml': PUBLICATION_INPUTS,
  'external-internal-packages.yaml': [
    'scripts/turbo-local.js',
    'scripts/turbo-platform.js',
  ],
  'finance-cloudflare.yaml': ['scripts/ci/finance-cutover-*'],
  'hive-cloudflare.yaml': ['scripts/ci/strip-server-source-maps.sh'],
  'mastermind-cloudflare.yaml': [
    'apps/web/src/lib/mastermind/fleet/**',
    ...PUBLICATION_INPUTS,
  ],
  'marketing-cloudflare.yaml': ['scripts/ci/marketing-native-artifact.test.py'],
  'gateway-cloudflare.yaml': [
    'scripts/ci/gateway-cf-traffic.mjs',
    'scripts/ci/void-cf-publisher.mjs',
    ...PUBLICATION_INPUTS,
  ],
  'mail-calendar-tasks-builds.yaml': [
    'scripts/ci/tasks-cf-upload*',
    'scripts/ci/tasks-native-publish*',
    'scripts/ci/tasks-release-fence*',
    'scripts/ci/void-cf-*',
    'scripts/ci/wave1-cf-output.mjs',
    'scripts/ci/cf-build-output-publisher.mjs',
    ...PUBLICATION_INPUTS,
  ],
  'meet-cloudflare.yaml': PUBLICATION_INPUTS,
  'mobile.yaml': [
    'packages/types/src/mastermind/fixtures/ask-v2.fixture.json',
    'packages/ui/src/sorbet.css',
  ],
  'status-api-cloudflare.yaml': PUBLICATION_INPUTS,
  'turbo-cache-cloudflare.yaml': PUBLICATION_INPUTS,
  'worlds-cloudflare.yaml': PUBLICATION_INPUTS,
};

function assertProtectedTriggers(file, on) {
  const triggers = structuredClone(on);
  for (const input of EXTRA_PROTECTED_INPUTS[file] ?? []) {
    assert.ok(
      triggers.push.paths.includes(input),
      `${file} must watch ${input}`
    );
    triggers.push.paths = triggers.push.paths.filter((path) => path !== input);
  }
  assert.equal(
    protectedTriggerDigest(file, triggers),
    PROTECTED_TRIGGERS[file],
    file
  );
}

function events(workflow) {
  const on = workflow.on;
  if (typeof on === 'string') return { [on]: null };
  if (Array.isArray(on))
    return Object.fromEntries(on.map((event) => [event, null]));
  return on;
}

function prReachable(workflow) {
  const on = events(workflow);
  if (Object.hasOwn(on, 'pull_request')) return true;
  if (Object.hasOwn(on, 'pull_request_target')) return true;
  if (!Object.hasOwn(on, 'push')) return false;
  const branches = on.push?.branches;
  return (
    !branches ||
    branches.some(
      (b) => !['main', 'production', 'release-please--branches--**'].includes(b)
    )
  );
}

function pullRequest(labels, action = 'synchronize', label) {
  return {
    github: {
      event_name: 'pull_request',
      event: {
        action,
        ...(label ? { label: { name: label } } : {}),
        pull_request: { labels: labels.map((name) => ({ name })) },
      },
    },
  };
}

function assertGeneratedWorkflowGates(file, workflow) {
  assert.ok(
    HEAVY_PR_WORKFLOWS.includes(file),
    `${file}: generated workflow is not heavy`
  );
  assert.ok(workflow.jobs?.['check-ci'], `${file}: missing check-ci job`);
  const ids = Object.keys(workflow.jobs).filter((id) => id !== 'affected-gate');
  assert.ok(ids.length >= 2, `${file}: missing qualification job`);
  for (const id of ids) {
    assert.ok(workflow.jobs?.[id], `${file}: missing ${id} job`);
    assert.ok(
      String(workflow.jobs[id].if ?? '').includes(PR_LABEL_GATE),
      `${file}: ${id} ready-for-ci gate missing`
    );
  }
}

test('generated start-bridge workflows are heavy and ready-for-ci gated', () => {
  const generated = fs.readdirSync(workflowsDir).filter((file) => {
    if (!file.endsWith('.yaml')) return false;
    return fs
      .readFileSync(path.join(workflowsDir, file), 'utf8')
      .split(/\r?\n/u, 1)[0]
      .includes('Generated by the start-bridge codemod');
  });
  for (const file of generated)
    assertGeneratedWorkflowGates(file, workflows[file]);
  assert.ok(generated.length > 0, 'expected generated workflows');
});

test('generated workflow gate assertion rejects a gate-removed in-memory copy', () => {
  const file = fs
    .readdirSync(workflowsDir)
    .find(
      (name) =>
        name.endsWith('.yaml') &&
        fs
          .readFileSync(path.join(workflowsDir, name), 'utf8')
          .split(/\r?\n/u, 1)[0]
          .includes('Generated by the start-bridge codemod')
    );
  assert.ok(file, 'expected generated workflow');
  const mutated = structuredClone(workflows[file]);
  mutated.jobs['check-ci'].if = 'true';
  assert.throws(
    () => assertGeneratedWorkflowGates(file, mutated),
    /check-ci ready-for-ci gate missing/u
  );
});

test('the gate admits only ready-for-ci PRs and never gates other events', () => {
  const gate = (scope) => evaluateExpression(PR_LABEL_GATE, scope);
  assert.equal(gate(pullRequest([])), false);
  assert.equal(gate(pullRequest(['WIP'])), false);
  assert.equal(gate(pullRequest([READY_LABEL])), true);
  assert.equal(
    gate(pullRequest([READY_LABEL], 'labeled', READY_LABEL)),
    true,
    'adding the label starts CI'
  );
  assert.equal(
    gate(pullRequest([READY_LABEL, 'WIP'], 'labeled', 'WIP')),
    true,
    'any label event on a ready PR is a real admitted run, never a skipped mask'
  );
  assert.equal(
    gate(pullRequest(['WIP'], 'labeled', 'WIP')),
    false,
    'other labels never admit an unready PR'
  );
  for (const event_name of ['push', 'workflow_dispatch', 'schedule']) {
    assert.equal(gate({ github: { event_name, event: {} } }), true);
  }
});

test('every PR-reachable workflow is classified exactly once', () => {
  const classified = [
    ...HEAVY_PR_WORKFLOWS,
    ...Object.keys(DESKTOP_DIAGNOSTICS),
    ...ADMISSION_PR_WORKFLOWS,
    ...ALWAYS_ON_PR_WORKFLOWS,
    ...PAUSED_PR_WORKFLOWS,
  ];
  assert.equal(new Set(classified).size, classified.length);
  const reachable = Object.keys(workflows).filter((file) =>
    prReachable(workflows[file])
  );
  assert.deepEqual([...classified].sort(), reachable.sort());
});

for (const file of [...HEAVY_PR_WORKFLOWS, ...REUSABLE_GATED_WORKFLOWS]) {
  test(`${file}: every PR job carries the ready-for-ci gate`, () => {
    const workflow = workflows[file];
    const pr =
      events(workflow).pull_request ??
      events(workflows['pr-checks.yaml']).pull_request;
    assert.ok(pr, 'heavy workflows validate PRs through pull_request');
    const labelFirst =
      !events(workflow).pull_request ||
      ['type-check.yaml', 'turbo-unit-tests.yaml'].includes(file);
    assert.equal(pr.types?.includes('opened'), !labelFirst, file);
    for (const type of [
      'synchronize',
      'reopened',
      'ready_for_review',
      'labeled',
    ]) {
      assert.ok(pr.types?.includes(type), `missing ${type}`);
    }
    for (const [id, job] of Object.entries(workflow.jobs)) {
      const condition = String(job.if ?? '');
      if (isQueueVerdict(file, id)) {
        assert.deepEqual(job.permissions, {});
        assert.equal(job.steps.length, 1);
        assert.equal(job.steps[0].uses, undefined);
        assert.equal(job['runs-on'], 'ubuntu-latest');
        assert.doesNotMatch(JSON.stringify(job), /secrets\.|github\.token/u);
        continue;
      }
      if (PAUSED_JOB.test(condition)) continue;
      assert.ok(
        condition === PR_LABEL_GATE ||
          withoutPrLabelGate(condition) !== condition,
        // Gating callers (not callees) means a skipped caller never starts
        // its reusable workflow, so no callee check is left pending.
        `${id}: job-level gate missing or not ANDed at top level`
      );
    }
    // A non-cancelling parent over superseding jobs (Oxc) never supersedes;
    // its jobs do.
    const jobPolicies = Object.values(workflow.jobs)
      .map((job) => job.concurrency)
      .filter((c) => c && c['cancel-in-progress'] !== false);
    const policies =
      workflow.concurrency &&
      (workflow.concurrency['cancel-in-progress'] !== false ||
        jobPolicies.length === 0)
        ? [workflow.concurrency]
        : jobPolicies;
    const groups = policies.map((c) => c.group);
    assert.ok(groups.length, 'PR runs need a superseding group');
    // A label event on a ready PR lands in the push run's group and cancels
    // it, so the newest check per name is always the admitted rerun.
    const scope = (action, label, labels = [READY_LABEL, 'WIP']) => ({
      github: {
        ...pullRequest([READY_LABEL, 'WIP'], action, label).github,
        workflow: workflow.name,
        ref: 'refs/pull/42/merge',
        sha: 'head',
        run_id: action === 'labeled' ? 2 : 1,
        run_attempt: 1,
        event: {
          ...pullRequest([READY_LABEL, 'WIP'], action, label).github.event,
          pull_request: {
            number: 42,
            labels: labels.map((name) => ({ name })),
          },
        },
      },
    });
    const push = scope('synchronize');
    const labelled = scope('labeled', 'WIP');
    // A push whose payload predates the label never shares (or cancels) the
    // admitted run's group.
    const unadmitted = scope('synchronize', undefined, ['WIP']);
    for (const policy of policies) {
      assert.equal(
        renderTemplate(policy.group, labelled),
        renderTemplate(policy.group, push),
        'label events must share the admitted run group'
      );
      const admittedGroup = renderTemplate(policy.group, labelled);
      if (admittedGroup === `${workflow.name}-pr-42`) {
        // One pull-request slot. A later admitted run cancels the older one,
        // including a run whose payload had not yet received ready-for-ci.
        assert.equal(
          renderTemplate(policy.group, unadmitted),
          admittedGroup,
          'one pull request uses one group'
        );
      } else {
        assert.ok(policy.group.endsWith(UNADMITTED_GROUP_SUFFIX), policy.group);
        assert.notEqual(
          renderTemplate(policy.group, unadmitted),
          admittedGroup,
          'unadmitted runs must never cancel an admitted run'
        );
      }
      if (policy.queue !== 'max') {
        assert.equal(
          evaluateExpression(String(policy['cancel-in-progress']), labelled),
          true
        );
      }
    }
  });
}

for (const file of [...ALWAYS_ON_PR_WORKFLOWS, ...PAUSED_PR_WORKFLOWS]) {
  test(`${file}: cheap and paused PR checks carry no label gate`, () => {
    const text = JSON.stringify(workflows[file]);
    assert.doesNotMatch(text, new RegExp(READY_LABEL, 'u'));
    assert.ok(
      !events(workflows[file]).pull_request?.types?.includes('labeled')
    );
  });
}

test('main, production, schedule and manual triggers are untouched', () => {
  assert.deepEqual(
    Object.keys(PROTECTED_TRIGGERS).sort(),
    [...HEAVY_PR_WORKFLOWS, ...REUSABLE_GATED_WORKFLOWS].sort()
  );
  for (const file of [...HEAVY_PR_WORKFLOWS, ...REUSABLE_GATED_WORKFLOWS]) {
    assertProtectedTriggers(file, workflows[file].on);
  }
  for (const [file, branches] of Object.entries(PUSH_TO_PR)) {
    const push = events(workflows[file]).push;
    assert.deepEqual(push.branches, branches, file);
    assert.equal(push['branches-ignore'], undefined, file);
  }
});

test('the unwrap is exact for plain, expression and missing conditions', () => {
  const plain = "needs.check-ci.outputs.should_run == 'true'";
  assert.equal(withoutPrLabelGate(`(${plain}) && (${PR_LABEL_GATE})`), plain);
  assert.equal(
    withoutPrLabelGate(`\${{ (${plain}) && (${PR_LABEL_GATE}) }}`),
    `\${{ ${plain} }}`
  );
  assert.equal(withoutPrLabelGate(PR_LABEL_GATE), undefined);
  assert.equal(withoutPrLabelGate(plain), plain);
});

test('heavy job conditions reject unlabelled events for humans, bots, fleet and stacks', () => {
  for (const file of HEAVY_PR_WORKFLOWS) {
    const workflow = workflows[file];
    const needs = Object.fromEntries(
      Object.keys(workflow.jobs).map((id) => [
        id,
        {
          result: 'success',
          outputs: {
            should_run: 'true',
            run_checks: 'true',
            affected_jobs: '{}',
          },
        },
      ])
    );
    for (const actor of [
      'Sokora',
      'vhpx',
      'dependabot[bot]',
      'claude[bot]',
      'github-actions[bot]',
    ]) {
      for (const action of ['opened', 'synchronize', 'reopened', 'labeled']) {
        for (const base of ['main', 'chore/stack-parent']) {
          const scope = {
            ...pullRequest([], action),
            needs,
            inputs: {},
          };
          scope.github.actor = actor;
          scope.github.ref = 'refs/pull/42/merge';
          scope.github.event.pull_request.draft = false;
          scope.github.event.pull_request.base = { ref: base };
          const ready = structuredClone(scope);
          ready.github.event.pull_request.labels = [{ name: READY_LABEL }];
          for (const [id, job] of Object.entries(workflow.jobs)) {
            const context = `${file}/${id}: ${actor}, ${action}, base=${base}`;
            assert.equal(
              Boolean(evaluateExpression(job.if, scope)),
              isQueueVerdict(file, id),
              context
            );
            const original = withoutPrLabelGate(job.if);
            assert.equal(
              Boolean(evaluateExpression(job.if, ready)),
              original === undefined ||
                Boolean(evaluateExpression(original, ready)),
              `${context}: labelled runs preserve the original job condition`
            );
          }
        }
      }
    }
  }
});

function assertProtectedPush(file, push) {
  assert.ok(
    push?.branches?.length,
    `${file}: push needs explicit protected branches`
  );
  assert.equal(push['branches-ignore'], undefined, file);
  for (const branch of push.branches) {
    assert.ok(
      ['main', 'production', 'release-please--branches--**'].includes(branch) ||
        (branch === 'land/**' &&
          ['turbo-unit-tests.yaml', 'type-check.yaml'].includes(file)),
      `${file}: ${branch} admits feature-branch pushes outside PR admission`
    );
  }
}

test('heavy workflows cannot start feature-branch push builds', () => {
  for (const file of HEAVY_PR_WORKFLOWS) {
    const on = events(workflows[file]);
    if (Object.hasOwn(on, 'push')) assertProtectedPush(file, on.push);
  }
  const push = events(workflows['mail-calendar-tasks-builds.yaml']).push;
  for (const branches of [
    undefined,
    ['**'],
    ['main', 'feature/**'],
    ['main', 'land/**'],
    ['main', '!production'],
  ]) {
    assert.throws(() =>
      assertProtectedPush('feature-bypass', { ...push, branches })
    );
  }
});

test('reported build push selectors preserve protected refs and release branches', () => {
  assert.deepEqual(
    events(workflows['mail-calendar-tasks-builds.yaml']).push.branches,
    ['main']
  );
  assert.equal(
    events(workflows['programming-app-builds.yaml']).push,
    undefined
  );
  assert.deepEqual(events(workflows['main-fast-checks.yaml']).push.branches, [
    'main',
  ]);
  for (const file of [
    'turbo-unit-tests.yaml',
    'type-check.yaml',
    'oxc-check.yaml',
  ]) {
    assert.deepEqual(
      events(workflows[file]).push.branches,
      file === 'oxc-check.yaml'
        ? ['main', 'release-please--branches--**']
        : ['main', 'release-please--branches--**', 'land/**'],
      file
    );
  }
  const release = workflows['release-please.yaml'];
  assert.match(
    JSON.stringify(release),
    /release-please--branches--production/u
  );
  assert.match(
    JSON.stringify(release),
    /release-please--branches--production--release-notes/u
  );
});

test('roadmap artifact admission rejects unlabelled PRs and preserves main dispatch', () => {
  const jobs = workflows['roadmap-cloudflare.yaml'].jobs;
  const decide = (event, labels, ref, relevant = true) => {
    const context = {
      github: {
        event_name: event,
        ref,
        event: { pull_request: { labels: labels.map((name) => ({ name })) } },
      },
      needs: {
        'check-ci': {
          result: 'success',
          outputs: { should_run: String(relevant) },
        },
        'affected-gate': {
          result: event === 'pull_request' ? 'success' : 'skipped',
          outputs: event === 'pull_request' ? { run: 'true' } : {},
        },
      },
    };
    return Object.fromEntries(
      Object.entries(jobs).map(([id, job]) => [
        id,
        evaluateExpression(job.if, context),
      ])
    );
  };
  assert.deepEqual(decide('pull_request', [], 'refs/pull/42/merge'), {
    'affected-gate': false,
    'check-ci': false,
    build: false,
  });
  assert.deepEqual(
    decide('pull_request', [READY_LABEL], 'refs/pull/42/merge'),
    { 'affected-gate': true, 'check-ci': true, build: true }
  );
  assert.equal(
    decide('pull_request', [READY_LABEL], 'refs/pull/42/merge', false).build,
    false
  );
  assert.equal(decide('workflow_dispatch', [], 'refs/heads/main').build, true);
  assert.equal(
    decide('workflow_dispatch', [], 'refs/heads/unreviewed').build,
    false
  );
});

test('exact smoke-input additions preserve every other protected trigger input', () => {
  const file = 'ai-cloudflare.yaml';
  const on = workflows[file].on;
  assertProtectedTriggers(file, on);
  for (const path of ['apps/ai/**', 'scripts/ci/ai-cutover-smoke.mjs']) {
    const changed = structuredClone(on);
    changed.push.paths = changed.push.paths.filter((input) => input !== path);
    assert.throws(() => assertProtectedTriggers(file, changed));
  }
  const widened = structuredClone(on);
  widened.push.paths.push('unreviewed/**');
  assert.throws(() => assertProtectedTriggers(file, widened));
});
