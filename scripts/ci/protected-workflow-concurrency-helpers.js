const assert = require('node:assert/strict');
const { matchesGlob } = require('node:path');
const vm = require('node:vm');
const { readAllWorkflows } = require('./workflow-yaml-test-helper');
const serialized = [
  'ci-reconciler.yaml',
  'colab-cloudflare.yaml',
  'coordination-cloudflare.yaml',
  'cron-control-cloudflare.yaml',
  'deploy-coordinator-cloudflare.yaml',
  'desktop-store-draft.yaml',
  'devbox-control-cloudflare.yaml',
  'discord-modal-deploy.yml',
  'easy-android-internal.yaml',
  'easy-parent-app-build.yaml',
  'main-follow-driver.yaml',
  'meet-cloudflare.yaml',
  'mobile-deploy-stores.yaml',
  'mobile-rn-internal-delivery.yaml',
  'mobile-rn-internal-hold.yaml',
  'mobile-rn-internal-timer.yaml',
  'mobile-store-release-trigger.yaml',
  'planner-held-app-alert.yaml',
  'playground-runtime-acceptance.yaml',
  'release-ai-package.yaml',
  'release-apis-package.yaml',
  'release-devbox-package.yaml',
  'release-editor-package.yaml',
  'release-google-package.yaml',
  'release-hooks-package.yaml',
  'release-icons-package.yaml',
  'release-internal-api-package.yaml',
  'release-please-auto-merge.yaml',
  'release-please-transient-retry.yaml',
  'release-please.yaml',
  'release-tip-keeper.yaml',
  'release-realtime-package.yaml',
  'release-sdk-dev.yaml',
  'release-sdk-package.yaml',
  'release-supabase-package.yaml',
  'release-cloudflare-package.yaml',
  'release-types-package.yaml',
  'release-typescript-config-package.yaml',
  'release-ui-package.yaml',
  'release-utils-package.yaml',
  'security-review-reclassify.yaml',
  'supabase-production.yaml',
  'supabase-staging.yaml',
  'timer-starter.yaml',
  'upskii-production-e2e.yaml',
  'vercel-production.yaml',
  'web-vinext-families-publish.yaml',
];
// Exceptions retain environment locks, bounded sandbox cleanup, or paused runtimes.
// Cloudflare app workflows are not exceptions: PR validation supersedes and only
// the production-only deploy job holds the serialized lock.
const prExceptions = {
  'playground-runtime-acceptance.yaml':
    'Real sandbox must finish bounded cleanup',
  'docker-setup-check.yaml': 'Docker runtime is paused',
  'rust-backend.yml': 'Rust and TanStack runtimes are paused',
};
const mainExceptions = {
  ...prExceptions,
  'easy-android-internal.yaml':
    'One queue keeps Google Play version codes rising and lets each upload finish',
  'easy-parent-app-build.yaml':
    'One queue keeps TestFlight build numbers increasing and lets each upload finish',
  'supabase-staging.yaml':
    'The migration job serializes exact-SHA marker evidence',
  'release-sdk-dev.yaml':
    'Dev publication retains its serial npm dist-tag lock',
  ...Object.fromEntries(
    serialized
      .filter((file) => /^release-[a-z-]+-package\.yaml$/u.test(file))
      .map((file) => [file, 'Package publication retains its serial npm lock'])
  ),
  // PR revisions supersede; main never cancels an active staging upload.
  'calendar-cloudflare.yaml':
    'Staging publication consumes the durable attempt ledger',
  'mail-cloudflare.yaml':
    'Staging publication consumes the durable attempt ledger',
  'oxc-check.yaml':
    'Main pushes keep a per-SHA non-cancelling validation parent; mutation locks stay separate',
  'tanstack-route-manifest.yaml': 'TanStack runtime is paused',
  'abuse-guard-cloudflare.yaml':
    'Each main SHA keeps its own non-cancelling artifact run; publication pins that run',
  'chat-realtime-cloudflare.yaml':
    'Each main SHA keeps its own non-cancelling artifact run; publication pins that run',
  'mastermind-store-cloudflare.yaml':
    'Each main SHA keeps its own non-cancelling artifact run; publication pins that run',
  'vault-witness-cloudflare.yaml':
    'Each main SHA keeps its own non-cancelling artifact run; publication pins that run',
};
// These workflows never cancel an active main push. Supabase Staging keeps a
// group per main SHA. Oxc keeps a per-SHA non-cancelling parent and per-SHA
// job-level validation groups; its mutation locks stay outside both.
const queuedMainBaselines = new Set([
  'oxc-check.yaml',
  'supabase-staging.yaml',
]);
const boundedMainProducers = new Set();
// Main pushes keep distinct sha/run_id/attempt groups with cancel-in-progress
// false; incremental checks in main-supersession.json still diff from their
// last green main run.
const mainSupersedeAllowed = {};
// Every workflow in main-supersession.json diffs a main push from its last
// green main run and coalesces first-attempt main pushes of itself under a
// non-cancelling main-ci-<workflow> group. These also carry production
// publication or repository mutation that never runs from a main push: it
// needs the production ref, a release dispatch, a planner caller or a
// job-level mutation lock. The pure-CI publication contract excludes them;
// main-push-latest-wins.test.js asserts their own contract.
const gatedMainSupersession = new Set([
  'apps-cloudflare.yaml',
  'calendar-cloudflare.yaml',
  'colab-cloudflare.yaml',
  'coordination-cloudflare.yaml',
  'deploy-coordinator-cloudflare.yaml',
  'devbox-control-cloudflare.yaml',
  'docs-app-cloudflare.yaml',
  'lettin-cloudflare.yaml',
  'mail-cloudflare.yaml',
  'mastermind-cloudflare.yaml',
  'oxc-check.yaml',
  'parley-cloudflare.yaml',
  'sheets-cloudflare.yaml',
  'slides-cloudflare.yaml',
  'wiki-cloudflare.yaml',
  'worlds-cloudflare.yaml',
]);
const supersedingMainWorkflows = require('./main-supersession.json');
const mainSupersession = supersedingMainWorkflows.filter(
  (file) => !gatedMainSupersession.has(file)
);
// The release gates never cancel an active main run
// (release-gates-main-push.test.js). Security Checks, TypeScript Type Check
// and Oxc Check keep per-SHA non-cancelling groups, so every main commit gets
// its own run. Test costs about 61 job-minutes a run, so its first main-push
// attempt takes one of a fixed number of non-cancelling lanes instead.
const releaseGateWorkflows = Object.freeze([
  'oxc-check.yaml',
  'security-checks.yaml',
  'turbo-unit-tests.yaml',
  'type-check.yaml',
]);
const mainLaneGates = Object.freeze({ 'turbo-unit-tests.yaml': 3 });
const isMainLaneGate = (file) => Object.hasOwn(mainLaneGates, file);
const releaseEvidencePerSha = new Set([
  ...releaseGateWorkflows.filter((file) => !isMainLaneGate(file)),
  'required-account-mfa-contract.yaml',
]);
const extraBoundedMainWorkflows = [
  'e2e-tests.yaml',
  'external-internal-packages.yaml',
  'mobile-build-android.yaml',
  'mobile-build-linux.yaml',
];
const mainBoundedQueue = [
  ...mainSupersession.filter(
    (file) => !releaseEvidencePerSha.has(file) && !isMainLaneGate(file)
  ),
  ...extraBoundedMainWorkflows,
];

function mainRunCancels(file) {
  return !queuedMainBaselines.has(file) && !boundedMainProducers.has(file);
}
const workflows = readAllWorkflows();
const filesByWorkflowName = new Map(
  Object.entries(workflows).map(([file, workflow]) => [workflow.name, file])
);
function pushesMain(workflow) {
  if (!Object.hasOwn(events(workflow), 'push')) return false;
  const push = events(workflow).push;
  // GitHub patterns with repetition or escaping do not use Node glob
  // semantics. Require a disposition for such filters conservatively.
  const unsupported = (pattern) => /[+?\\]/u.test(pattern);
  if (push?.branches) {
    if (push.branches.some(unsupported)) return true;
    return push.branches.reduce((included, pattern) => {
      const negated = pattern.startsWith('!');
      return matchesGlob('main', negated ? pattern.slice(1) : pattern)
        ? !negated
        : included;
    }, false);
  }
  if (push?.['branches-ignore']) {
    return !push['branches-ignore'].some(
      (pattern) => !unsupported(pattern) && matchesGlob('main', pattern)
    );
  }
  return !(push?.tags || push?.['tags-ignore']);
}
const mainArtifactProducers = Object.keys(workflows).filter(
  (file) =>
    pushesMain(workflows[file]) &&
    (/-cloudflare(?:-artifact)?\.ya?ml$/u.test(file) ||
      ['api-worker.yaml', 'mail-calendar-tasks-builds.yaml'].includes(file))
);
for (const file of mainArtifactProducers) queuedMainBaselines.add(file);
for (const file of mainSupersession) queuedMainBaselines.add(file);
for (const [file, workflow] of Object.entries(workflows)) {
  if (
    pushesMain(workflow) &&
    !mainExceptions[file] &&
    !mainSupersedeAllowed[file] &&
    !queuedMainBaselines.has(file)
  )
    boundedMainProducers.add(file);
}
function events(workflow) {
  const on = workflow.on;
  if (typeof on === 'string') return { [on]: null };
  if (Array.isArray(on))
    return Object.fromEntries(on.map((event) => [event, null]));
  return on;
}
function context(
  ref,
  sha = 'first',
  run_id = 1,
  event_name = 'push',
  number = 99
) {
  return {
    workflow: 'workflow',
    repository: 'tutur3u/platform',
    ref,
    sha,
    run_id,
    run_number: run_id,
    run_attempt: 1,
    event_name,
    head_ref: `fix/pr-${number}`,
    event: {
      workflow_run: {
        id: 7,
        conclusion: 'success',
        event: 'push',
        name: 'Production Deployment Planner',
        head_branch: 'production',
        head_repository: { full_name: 'tutur3u/platform' },
      },
      ...(['pull_request', 'pull_request_target'].includes(event_name)
        ? { pull_request: { number, head: { sha } } }
        : { pull_request: {} }),
    },
  };
}
function expression(source, github) {
  return vm.runInNewContext(
    // GitHub's `labels.*.name` and `commits.*.<list>` object filters are not
    // JavaScript.
    source
      .replaceAll('labels.*.name', 'labelNames')
      .replace(/commits\.\*\.(added|modified|removed)\b/gu, 'commitFiles.$1'),
    {
      github: {
        workflow_ref: `tutur3u/platform/.github/workflows/${filesByWorkflowName.get(github.workflow)}@${github.ref}`,
        ...github,
        event: {
          commits: [],
          ...github.event,
          commitFiles: Object.fromEntries(
            ['added', 'modified', 'removed'].map((list) => [
              list,
              (github.event?.commits ?? []).map((commit) => commit[list]),
            ])
          ),
          pull_request: {
            ...github.event?.pull_request,
            labelNames: (github.event?.pull_request?.labels ?? []).map(
              (label) => label.name
            ),
          },
        },
      },
      inputs: github.inputs ?? {},
      vars: {},
      contains: (items, item) => items.includes(item),
      toJSON: (item) => JSON.stringify(item),
      startsWith: (value, prefix) => value.startsWith(prefix),
      // GitHub casts both operands to strings, so a run number works too.
      endsWith: (value, suffix) =>
        String(value).toLowerCase().endsWith(String(suffix).toLowerCase()),
      format: (template, ...values) =>
        template.replace(/\{([0-9]+)\}/g, (_, index) => values[index]),
    },
    { timeout: 100 }
  );
}
function render(source, github) {
  if (typeof source !== 'string') return source;
  if (/^\$\{\{.*\}\}$/.test(source) && !source.slice(3, -2).includes('${{')) {
    return expression(source.slice(3, -2), github);
  }
  return source.replace(/\$\{\{(.*?)\}\}/g, (_, code) =>
    expression(code, github)
  );
}
function assertSupersedes(workflow, first, next) {
  const c = workflow.concurrency;
  assert.ok(c && typeof c === 'object', 'missing workflow concurrency');
  assert.equal(
    render(c['cancel-in-progress'], first),
    true,
    'must cancel older validation'
  );
  assert.equal(render(c['cancel-in-progress'], next), true);
  assert.notEqual(c.queue, 'max', 'cancelling workflows cannot use queue: max');
  assert.ok(render(c.group, first), 'group cannot be empty');
  assert.equal(
    render(c.group, first),
    render(c.group, next),
    'SHA/run must not split the group'
  );
  return render(c.group, first);
}
function assertPrSupersedes(workflow, eventName) {
  // Target events use the base ref, including main or production, rather than a merge ref.
  const ref =
    eventName === 'pull_request'
      ? 'refs/pull/99/merge'
      : 'refs/heads/production';
  const first = {
    ...context(ref, 'first', 1, eventName),
    workflow: workflow.name,
  };
  const next = {
    ...context(ref, 'second', 2, eventName),
    workflow: workflow.name,
  };
  const group = assertSupersedes(workflow, first, next);
  assert.notEqual(
    group,
    render(workflow.concurrency.group, {
      ...first,
      head_ref: 'fix/pr-100',
      ref: eventName === 'pull_request' ? 'refs/pull/100/merge' : ref,
      event: { pull_request: { number: 100, head: { sha: 'first' } } },
    }),
    'different PRs must not cancel one another'
  );
  return group;
}

// Cloudflare app workflows whose PR validation must never share the
// production deploy lock.
const cloudflareDeployLocks = [
  'colab-cloudflare.yaml',
  'deploy-coordinator-cloudflare.yaml',
  'meet-cloudflare.yaml',
];

// Control Worker workflows that deploy only from an exact main or
// release-tag release dispatch; workflow-control-worker-release-locks.test.js
// checks their locks.
const controlWorkerReleaseLocks = [
  'coordination-cloudflare.yaml',
  'cron-control-cloudflare.yaml',
  'devbox-control-cloudflare.yaml',
];

module.exports = {
  gatedMainSupersession,
  supersedingMainWorkflows,
  mainSupersession,
  releaseEvidencePerSha,
  releaseGateWorkflows,
  mainLaneGates,
  isMainLaneGate,
  extraBoundedMainWorkflows,
  mainBoundedQueue,
  mainSupersedeAllowed,
  cloudflareDeployLocks,
  controlWorkerReleaseLocks,
  serialized,
  prExceptions,
  mainExceptions,
  queuedMainBaselines,
  boundedMainProducers,
  mainArtifactProducers,
  pushesMain,
  mainRunCancels,
  workflows,
  events,
  context,
  expression,
  render,
  assertSupersedes,
  assertPrSupersedes,
};
