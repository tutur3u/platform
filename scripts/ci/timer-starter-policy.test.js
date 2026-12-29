const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { assertTimerStarterCannotPublish } = require('./timer-starter-policy');
const {
  completion,
  evaluateIf,
  repository,
} = require('./workflow-run-trust-test-helper');
const { readWorkflow, workflowsDir } = require('./workflow-yaml-test-helper');

const FILE = 'timer-starter.yaml';
const source = fs.readFileSync(path.join(workflowsDir, FILE), 'utf8');
const workflow = readWorkflow(FILE);
const step = (w, name) => w.jobs.start.steps.find((s) => s.name === name);
const CHECKOUT = 'Check out the starter';

test('the timer starter workflow passes its policy', () => {
  assertTimerStarterCannotPublish(workflow, source);
});

test('every widening of the timer starter is refused', () => {
  const mutations = {
    'an extra step': (w) =>
      w.jobs.start.steps.push({ run: 'gh workflow run release.yaml' }),
    'a second job': (w) => {
      w.jobs.extra = { 'runs-on': 'ubuntu-latest', steps: [] };
    },
    'checkout of the waking commit': (w) => {
      step(w, CHECKOUT).with.ref = '${{ steps.trigger.outputs.head_sha }}';
    },
    'checkout that keeps credentials': (w) => {
      delete step(w, CHECKOUT).with['persist-credentials'];
    },
    'a start without a mark': (w) => {
      step(w, 'Start it once').if = "steps.trigger.outputs.trusted == 'true'";
    },
    'no mark step': (w) => w.jobs.start.steps.splice(4, 1),
    'a mark that may fail': (w) => {
      step(w, 'Mark the slot as asked')['continue-on-error'] = true;
    },
    'a file name from the event': (w) => {
      step(w, 'Start it once').env.START_FILE =
        '${{ github.event.workflow_run.head_branch }}';
    },
    'a manual start': (w) => {
      w.on.workflow_dispatch = null;
    },
    'another waking workflow': (w) => {
      w.on.workflow_run.workflows.push('Test');
    },
    'no switch': (w) => {
      w.jobs.start.if = w.jobs.start.if.replace(
        "vars.TIMER_STARTER == 'on' &&",
        ''
      );
    },
    'a second attempt': (w) => {
      w.jobs.start.if = w.jobs.start.if.replace(
        'github.run_attempt == 1 &&',
        ''
      );
    },
    'write permission on contents': (w) => {
      w.jobs.start.permissions.contents = 'write';
    },
    'an environment': (w) => {
      w.jobs.start.environment = 'production';
    },
    'parallel starters': (w) => {
      delete w.concurrency;
    },
    'a wider producer': (w) => {
      const { env } = w.jobs.start.steps[0];
      env.TRUSTED_PRODUCERS = env.TRUSTED_PRODUCERS.replace(
        'main push',
        'main push,pull_request'
      );
    },
  };
  for (const [label, mutate] of Object.entries(mutations)) {
    const mutated = structuredClone(workflow);
    mutate(mutated);
    assert.notDeepEqual(mutated, workflow, label);
    assert.throws(
      () => assertTimerStarterCannotPublish(mutated, source),
      assert.AssertionError,
      label
    );
  }
  for (const text of ['X: ${{ secrets.GH_PAT }}', '    environment: x'])
    assert.throws(
      () => assertTimerStarterCannotPublish(workflow, `${source}\n${text}\n`),
      assert.AssertionError,
      text
    );
});

test('it takes a machine only when switched on and woken by main', () => {
  const runs = (overrides = {}, { attempt = 1, value = 'on' } = {}) =>
    evaluateIf(
      workflow.jobs.start.if,
      {
        ...completion(overrides.name ?? 'Main Fast Checks', 'main', {
          event: 'push',
          head_repository: { full_name: repository },
          ...overrides,
        }),
        run_attempt: attempt,
      },
      { vars: value === undefined ? {} : { TIMER_STARTER: value } }
    );
  const npm = 'Hourly npm releases';
  assert.equal(runs(), true);
  assert.equal(runs({ conclusion: 'failure' }), true);
  assert.equal(runs({ event: 'schedule', name: npm }), true);
  assert.equal(runs({ event: 'workflow_dispatch', name: npm }), true);

  for (const value of ['', 'off', 'enabled'])
    assert.equal(runs({}, { value }), false, value);
  assert.equal(
    evaluateIf(
      workflow.jobs.start.if,
      completion('Main Fast Checks', 'main', {
        event: 'push',
        head_repository: { full_name: repository },
      }),
      { vars: {} }
    ),
    false,
    'no variable'
  );
  assert.equal(runs({}, { attempt: 2 }), false);
  for (const overrides of [
    { conclusion: 'cancelled' },
    { event: 'pull_request' },
    { event: 'merge_group' },
    { event: 'push', name: npm },
    { head_branch: 'feature' },
    { head_repository: { full_name: 'attacker/platform' } },
    { head_repository: null },
    { name: 'Test' },
    { run_attempt: 2 },
  ])
    assert.equal(runs(overrides), false, JSON.stringify(overrides));
});
