const assert = require('node:assert/strict');

// The timer starter wakes on main-push completions and holds `actions: write`.
// Registry suites exempt it from their publication rules only through this
// check, so the whole workflow is pinned: triggers, concurrency, job condition,
// permissions and every step. No secret or environment is reachable, the only
// code it runs is scripts/ci/timer-starter.mjs at the workflow's own commit, and
// that script's only write starts a workflow from its fixed list on main
// (timer-starter.test.mjs). The trust step's script is the canonical one every
// workflow_run consumer shares (workflow-run-trigger-gate.test.js).
const FILE = 'timer-starter.yaml';
const TRUSTED = "steps.trigger.outputs.trusted == 'true'";
const CHOSEN = `${TRUSTED} && steps.choose.outputs.mark != ''`;
const TOKEN = '${{ github.token }}';

const EXPECTED = {
  keys: ['name', 'on', 'permissions', 'concurrency', 'jobs'],
  on: {
    workflow_run: {
      workflows: ['Main Fast Checks', 'Hourly npm releases'],
      types: ['completed'],
      branches: ['main'],
    },
  },
  permissions: {},
  concurrency: {
    group: 'timer-starter',
    'cancel-in-progress': false,
    queue: 'max',
  },
  jobs: ['start'],
  job: {
    name: 'Start one overdue workflow',
    if: [
      "github.repository == 'tutur3u/platform'",
      "vars.TIMER_STARTER == 'on'",
      'github.run_attempt == 1',
      'github.event.workflow_run.run_attempt == 1',
      "(github.event.workflow_run.conclusion == 'success' || github.event.workflow_run.conclusion == 'failure')",
      "((github.event.workflow_run.name == 'Main Fast Checks' && github.event.workflow_run.event == 'push') || (github.event.workflow_run.name == 'Hourly npm releases' && (github.event.workflow_run.event == 'schedule' || github.event.workflow_run.event == 'workflow_dispatch')))",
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
            'main-fast-checks.yaml 433923604 main push success,failure',
            'npm-hourly.yaml 470857183 main schedule,workflow_dispatch success,failure',
          ],
        },
        run: '<canonical trust step>',
      },
      {
        name: 'Check out the starter',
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
        name: 'Choose one overdue workflow',
        id: 'choose',
        if: TRUSTED,
        env: { GH_TOKEN: TOKEN },
        run: 'node scripts/ci/timer-starter.mjs choose',
      },
      {
        name: 'Mark the slot as asked',
        if: CHOSEN,
        uses: 'actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9',
        with: {
          name: '${{ steps.choose.outputs.mark }}',
          path: 'scripts/ci/timer-starter.mjs',
          'if-no-files-found': 'error',
          'retention-days': 7,
        },
      },
      {
        name: 'Start it once',
        if: CHOSEN,
        env: {
          GH_TOKEN: TOKEN,
          START_FILE: '${{ steps.choose.outputs.file }}',
          START_SLOT: '${{ steps.choose.outputs.slot }}',
          START_UNREAD: '${{ steps.choose.outputs.unread }}',
        },
        run: 'node scripts/ci/timer-starter.mjs start',
      },
    ],
  },
};

const words = (value) =>
  String(value ?? '')
    .trim()
    .replace(/\s+/gu, ' ');

// The workflow in the comparable form of EXPECTED; any added key fails.
function shapeOf(workflow) {
  const job = workflow.jobs?.start ?? {};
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
        const producers = String(step.env?.TRUSTED_PRODUCERS ?? '');
        return {
          ...step,
          env: {
            ...step.env,
            TRUSTED_PRODUCERS: producers.trim().split('\n').map(words),
          },
          run: '<canonical trust step>',
        };
      }),
    },
  };
}

function assertTimerStarterCannotPublish(workflow, source) {
  assert.equal(typeof source, 'string', FILE);
  assert.doesNotMatch(source, /\bsecrets\b/iu, `${FILE}: no secrets`);
  assert.doesNotMatch(
    source,
    /^\s*environment\s*:/mu,
    `${FILE}: no environment`
  );
  assert.deepEqual(shapeOf(workflow), EXPECTED, FILE);
  const trust = workflow.jobs.start.steps[0].run;
  assert.equal(typeof trust, 'string', FILE);
  assert.doesNotMatch(trust, /\$\{\{/u, `${FILE}: trust step interpolation`);
}

module.exports = { assertTimerStarterCannotPublish };
