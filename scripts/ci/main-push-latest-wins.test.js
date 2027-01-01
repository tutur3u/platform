// Gated main-supersession workflows (gatedMainSupersession in
// protected-workflow-concurrency-helpers.js) coalesce first-attempt main
// pushes of themselves under a non-cancelling main-ci-<workflow> group: a newer
// push replaces only a pending run and never an active one. Release gates in
// the set (releaseGateWorkflows) keep a per-SHA group instead; see
// release-gates-main-push.test.js. Reruns,
// dispatches, schedules, planner and PR callers, production refs and pull
// requests stay out of that group. None of their production publication,
// credential or repository-write jobs can run from a main push.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { matchesGlob } = require('node:path');
const { test } = require('node:test');
const {
  evaluateExpression,
  renderTemplate,
} = require('./github-expression-test-helper');
const {
  events,
  gatedMainSupersession,
  mainSupersession,
  pushesMain,
  releaseGateWorkflows,
  supersedingMainWorkflows,
  workflows,
} = require('./protected-workflow-concurrency-helpers');
const exemptions = require('./main-supersession-exemptions.json');
const {
  assertReleaseTipKeeperCannotPublish,
} = require('./release-tip-keeper-policy');
const { assertTimerStarterCannotPublish } = require('./timer-starter-policy');
const {
  assertMobileStoreReleaseTriggerCannotPublish,
} = require('./mobile-store-release-trigger-policy');

// Jobs that run from a main push by design. Staging uploads go through
// wave1-native-publish.yaml, whose own lock serializes without cancelling.
// Oxc closes outdated format PRs under its job-level mutation lock.
const mainPushJobs = {
  'apps-cloudflare.yaml': ['native-publish-staging'],
  'calendar-cloudflare.yaml': ['native-publish-staging'],
  'mail-cloudflare.yaml': ['native-publish-staging'],
  'oxc-check.yaml': ['close-outdated-format-pr'],
};
// Real callers run with their own events and refs. A reusable run inherits
// the caller's github context, including its workflow_ref.
function callerContexts(file) {
  const out = [];
  for (const [caller, workflow] of Object.entries(workflows)) {
    const calls = Object.values(workflow.jobs ?? {}).some(
      (job) => job.uses === `./.github/workflows/${file}`
    );
    if (!calls) continue;
    const on = events(workflow);
    if (Object.hasOwn(on, 'pull_request'))
      out.push({
        caller,
        event_name: 'pull_request',
        ref: 'refs/pull/42/merge',
        event: {
          pull_request: { number: 42, labels: [{ name: 'ready-for-ci' }] },
        },
      });
    for (const event_name of ['push', 'workflow_dispatch', 'schedule']) {
      if (!Object.hasOwn(on, event_name)) continue;
      for (const ref of ['refs/heads/main', 'refs/heads/production']) {
        const branch = ref.replace(/^refs\/heads\//u, '');
        const branches = on.push?.branches ?? ['**'];
        if (
          event_name === 'push' &&
          !branches.some((pattern) => matchesGlob(branch, pattern))
        )
          continue;
        out.push({ caller, event_name, ref });
      }
    }
  }
  return out;
}
const options = { allowedContexts: ['github', 'inputs', 'vars'] };

function mainGroupFor(file) {
  return `main-ci-${file.replace(/\.ya?ml$/u, '')}`;
}

function github(file, overrides = {}) {
  const ref = overrides.ref ?? 'refs/heads/main';
  return {
    workflow: workflows[file].name,
    workflow_ref: `tutur3u/platform/.github/workflows/${overrides.caller ?? file}@${ref}`,
    repository: 'tutur3u/platform',
    event_name: 'push',
    ref,
    ref_name: ref.replace(/^refs\/(?:heads|tags)\//u, ''),
    sha: 'a'.repeat(40),
    run_id: 11,
    run_attempt: 1,
    event: {},
    ...overrides,
  };
}

function run(policy, context) {
  const scope = { github: context, inputs: {}, vars: {} };
  return {
    group: renderTemplate(policy.group, scope, options),
    cancel: evaluateExpression(
      String(policy['cancel-in-progress']),
      scope,
      options
    ),
  };
}

function assertLatestWins(file, policy, on = events(workflows[file])) {
  const mainGroup = mainGroupFor(file);
  const first = run(policy, github(file));
  const next = run(policy, github(file, { sha: 'b'.repeat(40), run_id: 12 }));
  assert.deepEqual(first, { group: mainGroup, cancel: false }, file);
  assert.deepEqual(next, first, file);
  const pr = {
    event_name: 'pull_request',
    ref: 'refs/pull/42/merge',
    event: { pull_request: { number: 42, labels: [{ name: 'ready-for-ci' }] } },
  };
  const isolated = [
    { run_attempt: 2 },
    { event_name: 'workflow_dispatch' },
    { event_name: 'schedule' },
    { ref: 'refs/heads/production' },
    { ref: 'refs/heads/release-please--branches--main' },
    ...callerContexts(file),
    pr,
  ];
  // Any other workflow pushed on main must stay out of the main queue, even
  // if it calls this one: the workflow_ref guard decides membership.
  assert.notEqual(
    run(policy, github(file, { caller: 'any-caller.yaml' })).group,
    mainGroup,
    file
  );
  for (const overrides of isolated) {
    // Only events the workflow listens to can start a run.
    const event = overrides.event_name ?? 'push';
    if (!overrides.caller && !Object.hasOwn(on, event)) continue;
    // A direct push runs only on a branch its push filter accepts.
    const branch = (overrides.ref ?? 'refs/heads/main').replace(
      /^refs\/heads\//u,
      ''
    );
    const branches = on.push?.branches ?? ['**'];
    if (
      event === 'push' &&
      !overrides.caller &&
      !branches.some((pattern) => matchesGlob(branch, pattern))
    )
      continue;
    const label = `${file} ${JSON.stringify(overrides)}`;
    const once = run(policy, github(file, overrides));
    assert.notEqual(once.group, mainGroup, label);
    if (overrides.event_name !== 'pull_request') {
      // A run outside the main queue never cancels and keeps its own group,
      // so no later run can stop or replace it.
      assert.equal(once.cancel, false, label);
      const later = run(
        policy,
        github(file, { ...overrides, sha: 'b'.repeat(40), run_id: 12 })
      );
      assert.notEqual(later.group, once.group, label);
    }
  }
}

// needs.* results and outputs range over values that satisfy every gate, so a
// job is proven unreachable only by its event, ref, caller or input conditions.
function every(value) {
  return new Proxy(
    {},
    { get: (_, key) => (typeof key === 'symbol' ? undefined : value) }
  );
}

function needsScope(result, output) {
  return every({ result, outputs: every(output) });
}

function publishes(job) {
  const source = JSON.stringify(job);
  return (
    Object.hasOwn(job, 'environment') ||
    job.secrets === 'inherit' ||
    /secrets\.(CLOUDFLARE|CF_)/u.test(source) ||
    Object.values(job.permissions ?? {}).includes('write')
  );
}

function reachableFromMainPush(file, job) {
  if (job.if === undefined) return true;
  for (const result of ['success', 'skipped', 'failure'])
    for (const output of ['true', 'false'])
      for (const value of ['', 'true', 'enforce']) {
        const scope = {
          github: github(file),
          needs: needsScope(result, output),
          inputs: {},
          vars: every(value),
        };
        if (evaluateExpression(String(job.if), scope)) return true;
      }
  return false;
}

function assertGatedPublication(file, workflow) {
  const allowed = mainPushJobs[file] ?? [];
  const reachable = Object.entries(workflow.jobs)
    .filter(([, job]) => publishes(job))
    .filter(([, job]) => reachableFromMainPush(file, job))
    .map(([id]) => id);
  assert.deepEqual(reachable.sort(), [...allowed].sort(), file);
  for (const id of allowed) {
    const job = workflow.jobs[id];
    if (file === 'oxc-check.yaml') {
      assert.equal(job.concurrency['cancel-in-progress'], false, id);
      assert.equal(job.concurrency.queue, 'max', id);
      continue;
    }
    assert.equal(job.uses, './.github/workflows/wave1-native-publish.yaml', id);
    assert.equal(job.with.profile, 'staging', id);
  }
}

test('gated workflows are listed for last-green ranges and have one disposition', () => {
  assert.equal(gatedMainSupersession.size, 16);
  for (const file of gatedMainSupersession) {
    assert.ok(supersedingMainWorkflows.includes(file), file);
    assert.equal(mainSupersession.includes(file), false, file);
    assert.equal(Object.hasOwn(exemptions, file), false, file);
    assert.ok(pushesMain(workflows[file]), file);
    assert.ok(
      Object.hasOwn(events(workflows[file]), 'workflow_dispatch'),
      `${file} needs a dispatch entry point for exact-SHA evidence`
    );
  }
});

test('no workflow_run consumer of a gated workflow can publish', () => {
  const names = new Set(
    [...gatedMainSupersession].map((file) => workflows[file].name)
  );
  for (const [file, workflow] of Object.entries(workflows)) {
    const listened = events(workflow).workflow_run?.workflows ?? [];
    if (!listened.some((name) => names.has(name))) continue;
    if (file === 'timer-starter.yaml') {
      assertTimerStarterCannotPublish(
        workflow,
        fs.readFileSync(
          path.join(__dirname, '../../.github/workflows', file),
          'utf8'
        )
      );
      continue;
    }
    if (file === 'release-tip-keeper.yaml') {
      assertReleaseTipKeeperCannotPublish(
        workflow,
        fs.readFileSync(
          path.join(__dirname, '../../.github/workflows', file),
          'utf8'
        )
      );
      continue;
    }
    if (file === 'mobile-store-release-trigger.yaml') {
      assertMobileStoreReleaseTriggerCannotPublish(
        workflow,
        fs.readFileSync(
          path.join(__dirname, '../../.github/workflows', file),
          'utf8'
        )
      );
      continue;
    }
    // main-follow-driver wakes on Mastermind and dispatches releases inside
    // its own release-tagger environment; it never reads a push artifact.
    assert.equal(file, 'main-follow-driver.yaml', file);
    assert.doesNotMatch(
      JSON.stringify(workflow),
      /secrets\.(CLOUDFLARE|CF_)/u,
      file
    );
  }
});

for (const file of gatedMainSupersession) {
  if (!releaseGateWorkflows.includes(file)) {
    test(`${file} coalesces pending main pushes and isolates every other run`, () => {
      assertLatestWins(file, workflows[file].concurrency);
    });
  }
  test(`${file} publishes nothing from a main push`, () => {
    assertGatedPublication(file, workflows[file]);
  });
}

test('Main Fast Checks coalesces pending main pushes like the gated set', () => {
  assertLatestWins(
    'main-fast-checks.yaml',
    workflows['main-fast-checks.yaml'].concurrency
  );
});

test('the latest-wins contract rejects unsafe policies', () => {
  const file = 'parley-cloudflare.yaml';
  const policy = workflows[file].concurrency;
  // A cancelling main queue would stop an active run.
  assert.throws(() =>
    assertLatestWins(file, { ...policy, 'cancel-in-progress': true })
  );
  // A main queue without the run_attempt guard would replace a pending rerun.
  assert.throws(() =>
    assertLatestWins(file, {
      ...policy,
      group: policy.group.replace(' && github.run_attempt == 1', ''),
    })
  );
  // A main queue without the workflow_ref guard would replace planner callers.
  assert.throws(() =>
    assertLatestWins(file, {
      ...policy,
      group: policy.group.replace(
        " && endsWith(github.workflow_ref, '/parley-cloudflare.yaml@refs/heads/main')",
        ''
      ),
    })
  );
  // A deploy job without its production-ref gate would run on a main push.
  const deploy = structuredClone(workflows['colab-cloudflare.yaml']);
  deploy.jobs.deploy.if = "needs.validate.result == 'success'";
  assert.throws(() => assertGatedPublication('colab-cloudflare.yaml', deploy));
  // A staging upload outside the reusable serialized publisher is refused.
  const staging = structuredClone(workflows['calendar-cloudflare.yaml']);
  staging.jobs['native-publish-staging'].with.profile = 'production';
  assert.throws(() =>
    assertGatedPublication('calendar-cloudflare.yaml', staging)
  );
});
