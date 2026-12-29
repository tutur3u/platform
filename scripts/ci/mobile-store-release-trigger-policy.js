const assert = require('node:assert/strict');

// The mobile store release trigger wakes on green main-push release gate
// completions and holds `actions: write`. Registry suites exempt it from their
// publication rules only through this check, so the whole workflow is pinned:
// its triggers, concurrency, job condition, permissions and every step. No
// secret or environment is reachable, it checks out the workflow's own main
// commit rather than the triggering run's, it downloads no artifact, and the
// only code it runs is scripts/mobile-deployment/store-release-trigger.mjs,
// whose only write is one `mode=release` dispatch of mobile-deploy-stores.yaml
// on main (store-release-trigger.test.mjs). The release run keeps its own
// admission and version allocation; mobile-store-beta has no required
// reviewer and allows main only. The trust
// step's script is the canonical one every workflow_run consumer shares
// (workflow-run-trigger-gate.test.js).
const FILE = 'mobile-store-release-trigger.yaml';
const TRUSTED = "steps.trigger.outputs.trusted == 'true'";
const TOKEN = '${{ github.token }}';

const EXPECTED = {
  keys: ['name', 'on', 'permissions', 'concurrency', 'jobs'],
  on: {
    workflow_run: {
      workflows: [
        'Security Checks',
        'TypeScript Type Check',
        'Oxc Check',
        'Test',
      ],
      types: ['completed'],
      branches: ['main'],
    },
  },
  permissions: {},
  concurrency: {
    group:
      'mobile-store-release-trigger-${{ github.event.workflow_run.head_sha }}',
    'cancel-in-progress': false,
    queue: 'max',
  },
  job: {
    name: 'Start the mobile store release',
    if: [
      'false',
      "github.repository == 'tutur3u/platform'",
      "github.event.workflow_run.conclusion == 'success'",
      "github.event.workflow_run.event == 'push'",
      "github.event.workflow_run.head_branch == 'main'",
      'github.event.workflow_run.head_repository.full_name == github.repository',
    ].join(' && '),
    'runs-on': 'ubuntu-latest',
    'timeout-minutes': 20,
    permissions: { actions: 'write', contents: 'read' },
    steps: [
      {
        name: 'Verify trusted trigger',
        id: 'trigger',
        env: {
          GH_TOKEN: TOKEN,
          TRUSTED_PRODUCERS: [
            'security-checks.yaml 393573666 main push success',
            'type-check.yaml 213156135 main push success',
            'oxc-check.yaml 410245051 main push success',
            'turbo-unit-tests.yaml 137637844 main push success',
          ],
        },
        run: '<canonical trust step>',
      },
      {
        name: 'Check out main',
        if: TRUSTED,
        uses: 'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1',
        with: {
          ref: '${{ github.sha }}',
          'fetch-depth': 0,
          'persist-credentials': false,
        },
      },
      {
        name: 'Use Node.js 24',
        if: TRUSTED,
        uses: 'actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1',
        with: { 'node-version': 24, 'package-manager-cache': false },
      },
      {
        name: 'Release the tip when it is due',
        if: TRUSTED,
        env: {
          GH_TOKEN: TOKEN,
          HEAD_SHA: '${{ steps.trigger.outputs.head_sha }}',
          MAC_APP_STORE_ENABLED: "${{ vars.MAC_APP_STORE_ENABLED == 'true' }}",
        },
        run: 'node scripts/mobile-deployment/store-release-trigger.mjs',
      },
      {
        name: 'Show how to start the release by hand',
        if: 'failure() || cancelled()',
        run: 'echo "::error title=Mobile store release not confirmed::Check for a queued or running release first. To start one by hand: gh workflow run mobile-deploy-stores.yaml --repo tutur3u/platform --ref main -f mode=release -f source_sha=CHECKED_FULL_SHA"',
      },
    ],
  },
};

const words = (value) =>
  String(value ?? '')
    .trim()
    .replace(/\s+/gu, ' ');

// The workflow in the comparable form of EXPECTED; any added key fails the
// comparison.
function shapeOf(workflow) {
  const job = workflow.jobs?.release ?? {};
  return {
    keys: Object.keys(workflow),
    on: workflow.on,
    permissions: workflow.permissions,
    concurrency: workflow.concurrency,
    jobs: Object.keys(workflow.jobs ?? {}),
    job: {
      ...job,
      if: words(job.if),
      steps: (job.steps ?? []).map((step, index) => {
        if (index !== 0) {
          return step.run === undefined
            ? step
            : { ...step, run: words(step.run) };
        }
        const env = { ...step.env };
        if ('TRUSTED_PRODUCERS' in env) {
          env.TRUSTED_PRODUCERS = String(env.TRUSTED_PRODUCERS)
            .trim()
            .split('\n')
            .map(words);
        }
        return { ...step, env, run: '<canonical trust step>' };
      }),
    },
  };
}

function assertMobileStoreReleaseTriggerCannotPublish(workflow, source) {
  assert.equal(typeof source, 'string', FILE);
  assert.doesNotMatch(source, /\bsecrets\b/iu, `${FILE}: no secrets`);
  assert.doesNotMatch(
    source,
    /^\s*environment\s*:/mu,
    `${FILE}: no environment`
  );
  assert.doesNotMatch(
    source,
    /download-artifact|\/artifacts\b|pending_deployments|\/cancel\b/u,
    `${FILE}: no artifacts, approvals or cancels`
  );
  assert.deepEqual(shapeOf(workflow), { ...EXPECTED, jobs: ['release'] }, FILE);
  const trust = workflow.jobs.release.steps[0].run;
  assert.equal(typeof trust, 'string', FILE);
  assert.doesNotMatch(trust, /\$\{\{/u, `${FILE}: trust step interpolation`);
}

module.exports = { assertMobileStoreReleaseTriggerCannotPublish };
