const assert = require('node:assert/strict');

// The release tip keeper wakes on main-push gate completions (Test, Main Fast
// Checks, Oxc Check) and holds `actions: write`. Registry suites exempt it from
// their publication rules only through this check, so the whole workflow is
// pinned: its triggers, concurrency, job condition, permissions and every
// step. No secret or environment is reachable, the only code it runs is
// scripts/ci/release-tip-keeper.mjs at the workflow's own commit, and that
// script's only write is a whole-run `gh run rerun` (release-tip-keeper.test.mjs).
// The trust step's script is the canonical one every workflow_run consumer
// shares (workflow-run-trigger-gate.test.js).
const FILE = 'release-tip-keeper.yaml';
const TRUSTED = "steps.trigger.outputs.trusted == 'true'";
const TOKEN = '${{ github.token }}';

const EXPECTED = {
  keys: ['name', 'on', 'permissions', 'concurrency', 'jobs'],
  on: {
    workflow_run: {
      workflows: ['Test', 'Main Fast Checks', 'Oxc Check'],
      types: ['completed'],
      branches: ['main'],
    },
  },
  permissions: {},
  concurrency: {
    group: 'release-tip-keeper',
    'cancel-in-progress': false,
    queue: 'max',
  },
  job: {
    name: 'Keep the release tip',
    if: [
      "github.repository == 'tutur3u/platform'",
      "github.event.workflow_run.conclusion == 'cancelled'",
      'github.event.workflow_run.run_attempt == 1',
      "github.event.workflow_run.event == 'push'",
      "github.event.workflow_run.head_branch == 'main'",
      'github.event.workflow_run.head_repository.full_name == github.repository',
    ].join(' && '),
    'runs-on': 'ubuntu-latest',
    'timeout-minutes': 5,
    permissions: { actions: 'write', contents: 'read' },
    steps: [
      {
        name: 'Verify trusted trigger',
        id: 'trigger',
        env: {
          GH_TOKEN: TOKEN,
          TRUSTED_PRODUCERS: [
            'turbo-unit-tests.yaml 137637844 main push cancelled',
            'main-fast-checks.yaml 433923604 main push cancelled',
            'oxc-check.yaml 410245051 main push cancelled',
          ],
        },
        run: '<canonical trust step>',
      },
      {
        name: 'Check out keeper',
        if: TRUSTED,
        uses: 'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1',
        with: {
          ref: '${{ github.sha }}',
          'persist-credentials': false,
          'sparse-checkout': 'scripts/ci',
        },
      },
      {
        name: 'Use Node.js 24',
        if: TRUSTED,
        uses: 'actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1',
        with: { 'node-version': 24, 'package-manager-cache': false },
      },
      {
        name: "Rerun the candidate's cancelled gates",
        if: TRUSTED,
        env: { GH_TOKEN: TOKEN },
        run: 'node scripts/ci/release-tip-keeper.mjs',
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
  const job = workflow.jobs?.keep ?? {};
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
        if (index !== 0) return step;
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

function assertReleaseTipKeeperCannotPublish(workflow, source) {
  assert.equal(typeof source, 'string', FILE);
  assert.doesNotMatch(source, /\bsecrets\b/iu, `${FILE}: no secrets`);
  assert.doesNotMatch(
    source,
    /^\s*environment\s*:/mu,
    `${FILE}: no environment`
  );
  assert.deepEqual(shapeOf(workflow), { ...EXPECTED, jobs: ['keep'] }, FILE);
  const trust = workflow.jobs.keep.steps[0].run;
  assert.equal(typeof trust, 'string', FILE);
  assert.doesNotMatch(trust, /\$\{\{/u, `${FILE}: trust step interpolation`);
}

module.exports = { assertReleaseTipKeeperCannotPublish };
