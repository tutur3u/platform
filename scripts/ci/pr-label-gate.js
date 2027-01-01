// Hosted PR CI admission: heavy pull_request jobs run only on PRs labelled
// ready-for-ci. Push, schedule and manual events are never gated.
const READY_LABEL = 'ready-for-ci';

// Admission depends only on the label being present, never on which label
// event fired. Any label event on a ready PR is therefore a real admitted run
// in the same PR group: it supersedes the in-progress run, so the newest check
// per name is always genuine evidence and never a skipped mask over a red run.
// (Labels added with GITHUB_TOKEN, such as the security classifier's, start no
// workflow run at all.)
const PR_LABEL_GATE = `github.event_name != 'pull_request' || contains(github.event.pull_request.labels.*.name, '${READY_LABEL}')`;

// PR runs whose payload lacks the label land in their own group, so a push
// created just before the label was added (push/label race) can never cancel
// the admitted run. Renders empty for push, schedule and manual events.
const UNADMITTED_GROUP_SUFFIX = `\${{ github.event_name == 'pull_request' && !contains(github.event.pull_request.labels.*.name, '${READY_LABEL}') && '-unadmitted' || '' }}`;

// Branch-push validators moved their non-protected pushes to the gated
// pull_request trigger; protected and generated refs keep push validation.
const PROTECTED_PUSH_BRANCHES = ['main', 'release-please--branches--**'];
const PUSH_TO_PR = {
  'oxc-check.yaml': PROTECTED_PUSH_BRANCHES,
  'discord-python-ci.yml': PROTECTED_PUSH_BRANCHES,
  'supabase-baseline.yaml': ['main', 'release-please--branches--**'],
  'turbo-unit-tests.yaml': [...PROTECTED_PUSH_BRANCHES, 'land/**'],
  'type-check.yaml': [...PROTECTED_PUSH_BRANCHES, 'land/**'],
};

const HEAVY_PR_WORKFLOWS = [
  'ai-cloudflare.yaml',
  'api-cloudflare.yaml',
  'api-worker.yaml',
  'app-builds-affected.yaml',
  'apps-cloudflare.yaml',
  'calendar-cloudflare.yaml',
  'calendar-generation-contract.yaml',
  'chat-cloudflare.yaml',
  'cms-cloudflare.yaml',
  'cms-renderer-cloudflare.yaml',
  'colab-cloudflare.yaml',
  'connected-mail-accounts-contract.yaml',
  'contacts-cloudflare.yaml',
  'desktop-app-tests.yaml',
  'desktop-canary-rehearsal.yaml',
  'contacts-start-candidate.yaml',
  'coordination-cloudflare.yaml',
  'creator-identity-contract.yaml',
  'cron-control-cloudflare.yaml',
  'deploy-coordinator-cloudflare.yaml',
  'desktop-beta.yaml',
  'devbox-control-cloudflare.yaml',
  'discord-python-ci.yml',
  'docs-app-cloudflare.yaml',
  'drive-cloudflare-artifact.yaml',
  'e2e-fixture-smoke-report-only.yaml',
  'e2e-framework-report-only.yaml',
  'external-cloudflare.yaml',
  'external-internal-packages.yaml',
  'external-project-page-versions-contract.yaml',
  'external-project-storage-analytics-contract.yaml',
  'fee-lock-database-contract.yaml',
  'finance-cloudflare.yaml',
  'forms-cloudflare.yaml',
  'gateway-cloudflare.yaml',
  'git-cloudflare.yaml',
  'hive-cloudflare.yaml',
  'infrastructure-cloudflare.yaml',
  'inventory-cloudflare.yaml',
  'inventory-offline-contract.yaml',
  'learn-cloudflare.yaml',
  'lettin-cloudflare.yaml',
  'lms-cloudflare.yaml',
  'mail-calendar-tasks-builds.yaml',
  'mail-cloudflare.yaml',
  'mail-profile-runtime-contract.yaml',
  'marketing-cloudflare.yaml',
  'mastermind-cloudflare.yaml',
  'meet-cloudflare.yaml',
  'mind-cloudflare.yaml',
  'mobile-build-android.yaml',
  'mobile-build-ios.yaml',
  'mobile-build-linux.yaml',
  'mobile-build-macos.yaml',
  'mobile-build-windows.yaml',
  'mobile-e2e-framework-report-only.yaml',
  'mobile.yaml',
  'nova-cloudflare.yaml',
  'ops-hub-cloudflare.yaml',
  'parley-cloudflare.yaml',
  'pay-cloudflare.yaml',
  'periodic-report-delivery-contract.yaml',
  'playground-cloudflare.yaml',
  'playground-runtime-acceptance.yaml',
  'programming-database-contract.yaml',
  'public-schema-guard.yaml',
  'report-review-receipts-contract.yaml',
  'required-account-mfa-contract.yaml',
  'research-cloudflare.yaml',
  'rewise-cloudflare.yaml',
  'roadmap-cloudflare.yaml',
  'sdk-package-qualification.yaml',
  'security-egress-contract.yaml',
  'shortener-cloudflare.yaml',
  'sso-persistence-contract.yaml',
  'status-api-cloudflare.yaml',
  'storefront-cloudflare.yaml',
  'supabase-baseline.yaml',
  'task-board-database-contract.yaml',
  'teach-cloudflare.yaml',
  'time-tracker-control-contract.yaml',
  'topic-delivery-foundation-contract.yaml',
  'tools-cloudflare.yaml',
  'track-cloudflare.yaml',
  'tsrs-shadow.yaml',
  'turbo-cache-cloudflare.yaml',
  'turbo-unit-tests.yaml',
  'tutoring-absence-credit-contract.yaml',
  'tutoring-teacher-hours-contract.yaml',
  'type-check.yaml',
  'web-start-candidate.yaml',
  'whiteboards-cloudflare.yaml',
  'wiki-cloudflare.yaml',
  'windows-programs.yaml',
  'slides-cloudflare.yaml',
  'sheets-cloudflare.yaml',
  'workspace-cloudflare.yaml',
  'workspace-permission-scope-contract.yaml',
  'workspace-resource-grants-contract.yaml',
  'worlds-browser-fixture.yaml',
  'worlds-cloudflare.yaml',
];

// Sub-minute, script-only or security checks that stay on for every PR push.
const ALWAYS_ON_PR_WORKFLOWS = [
  'route-permissions.yaml',
  'security-checks.yaml',
];

// Admission controls run before label-gated validation can start.
const ADMISSION_PR_WORKFLOWS = ['pr-checks.yaml'];
const REUSABLE_GATED_WORKFLOWS = [
  'oxc-check.yaml',
  'docs-seo-check.yaml',
  'i18n-check.yaml',
  'i18n-validation.yaml',
];

// Paused runtimes keep their retained policy and are neither gated nor run.
const PAUSED_PR_WORKFLOWS = [
  'docker-setup-check.yaml',
  'e2e-tests.yaml',
  'rust-backend.yml',
  'tanstack-route-manifest.yaml',
];

// Exact inverse of the gate wrapper: plain `X` became `(X) && (GATE)`,
// `${{ X }}` became `${{ (X) && (GATE) }}` and a missing `if` became `GATE`.
// Lets older workflow tests keep asserting their original job conditions.
function withoutPrLabelGate(condition) {
  if (typeof condition !== 'string') return condition;
  if (condition === PR_LABEL_GATE) return undefined;
  const tail = `) && (${PR_LABEL_GATE})`;
  if (condition.startsWith('${{ (') && condition.endsWith(`${tail} }}`)) {
    return `\${{ ${condition.slice(5, -(tail.length + 3))} }}`;
  }
  if (condition.startsWith('(') && condition.endsWith(tail)) {
    return condition.slice(1, -tail.length);
  }
  return condition;
}

function withoutWorkflowLabelGate(workflow) {
  if (!workflow?.jobs) return workflow;
  const jobs = Object.fromEntries(
    Object.entries(workflow.jobs).map(([id, job]) => {
      const condition = withoutPrLabelGate(job?.if);
      const { if: _gated, ...rest } = job;
      return [id, condition === undefined ? rest : { ...rest, if: condition }];
    })
  );
  return { ...workflow, jobs };
}

// Rewrites the label `contains(...labels.*.name, '...')` into plain
// JavaScript for tests that evaluate GitHub expressions with vm/Function.
function labelExpressionToJs(expression) {
  return expression.replace(
    /contains\(github\.event\.pull_request\.labels\.\*\.name, ('[^']*')\)/gu,
    '((github.event?.pull_request?.labels ?? []).some((label) => label.name === $1))'
  );
}

// Digest of every non-PR trigger. Converted workflows drop only the push
// branch selector, so their paths and other triggers must stay identical.
function protectedTriggerDigest(file, on) {
  const triggers = {};
  for (const key of [
    'push',
    'workflow_dispatch',
    'schedule',
    'workflow_call',
    'release',
    'workflow_run',
  ]) {
    if (!on || !Object.hasOwn(on, key)) continue;
    let value = on[key] ?? null;
    if (key === 'push' && PUSH_TO_PR[file] && value) {
      const rest = Object.entries(value).filter(
        ([name]) => name !== 'branches' && name !== 'branches-ignore'
      );
      value = rest.length ? Object.fromEntries(rest) : null;
    }
    triggers[key] = value;
  }
  return require('node:crypto')
    .createHash('sha256')
    .update(JSON.stringify(triggers))
    .digest('hex')
    .slice(0, 16);
}

// Desktop maintainers must remove these three temporary diagnostics and their exception by 15 January 2027.
const DESKTOP_DIAGNOSTICS = Object.freeze({
  'desktop-intel-diagnostic.yaml': 'intel',
  'desktop-linux-diagnostic.yaml': 'package',
  'desktop-windows-diagnostic.yaml': 'build',
});

// Apply desktop-diagnostic only before ready-for-ci. The reviewed steps
// include checkout without credentials and have no upload or publish step.
const diagnosticInputs = {
  intel: [
    'macos-26-intel',
    '4b8bfeb437df501baa60f05bc61251ca8060f465ec5ccc26c86b1acd0a6af276',
  ],
  package: [
    'ubuntu-24.04',
    '77a506ae2f042f4e2371ac31acd9b39f54bd1396350825fee35c5ccc859c92b8',
  ],
  build: [
    'windows-2025',
    '4fc92563c35ffba3ddd26376e427aec3a6fae52564478dcf351efa19ab04349d',
  ],
};
function isDesktopDiagnostic(file, workflow) {
  if (!Object.hasOwn(DESKTOP_DIAGNOSTICS, file)) return false;
  const id = DESKTOP_DIAGNOSTICS[file];
  const job = workflow.jobs?.[id];
  const events = workflow.on ?? {};
  const pr = events.pull_request;
  return (
    !!job &&
    Object.keys(workflow.jobs).length === 1 &&
    Object.keys(events).length === 1 &&
    Object.keys(job).every((key) =>
      ['if', 'runs-on', 'timeout-minutes', 'steps'].includes(key)
    ) &&
    !Object.hasOwn(workflow, 'env') &&
    !Object.hasOwn(workflow, 'defaults') &&
    job['runs-on'] === diagnosticInputs[id][0] &&
    require('node:crypto')
      .createHash('sha256')
      .update(JSON.stringify(job.steps ?? []))
      .digest('hex') === diagnosticInputs[id][1] &&
    JSON.stringify(pr?.types) === '["labeled"]' &&
    JSON.stringify(pr?.paths) ===
      JSON.stringify(['.github/workflows/' + file]) &&
    job.if ===
      `github.repository == 'tutur3u/platform' && github.run_attempt == '1' && github.event_name == 'pull_request' && github.event.action == 'labeled' && github.event.pull_request.draft == false && github.event.pull_request.head.repo.full_name == github.repository && github.event.label.name == 'desktop-diagnostic' && contains(github.event.pull_request.labels.*.name, 'desktop-diagnostic') && !contains(github.event.pull_request.labels.*.name, 'ready-for-ci')` &&
    JSON.stringify(workflow.permissions) === '{"contents":"read"}' &&
    !Object.hasOwn(job, 'permissions') &&
    !Object.hasOwn(job, 'environment') &&
    !Object.hasOwn(job, 'strategy') &&
    !Object.hasOwn(job, 'uses') &&
    job['timeout-minutes'] === 25 &&
    workflow.concurrency?.group ===
      (id === 'package' ? 'desktop-linux-x64-diagnostic' : file.slice(0, -5)) &&
    workflow.concurrency?.['cancel-in-progress'] === false &&
    !/\bsecrets\b|github\s*(?:\.\s*token|\[)/iu.test(JSON.stringify(workflow))
  );
}

module.exports = {
  DESKTOP_DIAGNOSTICS,
  isDesktopDiagnostic,
  labelExpressionToJs,
  ADMISSION_PR_WORKFLOWS,
  REUSABLE_GATED_WORKFLOWS,
  ALWAYS_ON_PR_WORKFLOWS,
  HEAVY_PR_WORKFLOWS,
  PAUSED_PR_WORKFLOWS,
  PR_LABEL_GATE,
  protectedTriggerDigest,
  PROTECTED_PUSH_BRANCHES,
  PUSH_TO_PR,
  READY_LABEL,
  UNADMITTED_GROUP_SUFFIX,
  withoutPrLabelGate,
  withoutWorkflowLabelGate,
};
