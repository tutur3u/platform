import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { decide } from './affected-gate.mjs';
import { affectedResult, buildPlan, matchWorkflowPath } from './ci-plan.mjs';

const require = createRequire(import.meta.url);
const { evaluateExpression } = require('./github-expression-test-helper.js');
const { readAllWorkflows } = require('./workflow-yaml-test-helper.js');

const workflows = readAllWorkflows();
const settings = 'tuturuuu.ci.ts';
const sharedFile = 'packages/ui/src/button.tsx';

// These build and check an app on main. They publish nothing there, and no
// release reads their runs.
const buildOnly = [
  'ai',
  'chat',
  'cms',
  'contacts',
  'docs-app',
  'finance',
  'forms',
  'hive',
  'infrastructure',
  'inventory',
  'learn',
  'lettin',
  'marketing',
  'mind',
  'nova',
  'parley',
  'pay',
  'playground',
  'rewise',
  'sheets',
  'shortener',
  'slides',
  'storefront',
  'teach',
  'tools',
  'track',
  'whiteboards',
  'wiki',
  'workspace',
].map((app) => `${app}-cloudflare.yaml`);

// Main runs that a release reads, that can publish, or that check these files.
const alwaysStarted = [
  'apps-cloudflare.yaml',
  'calendar-cloudflare.yaml',
  'mail-cloudflare.yaml',
  'mail-calendar-tasks-builds.yaml',
  'meet-cloudflare.yaml',
  'worlds-cloudflare.yaml',
];

const starts = (file, event, files) =>
  files.some((changed) =>
    workflows[file].on[event].paths.some((pattern) =>
      matchWorkflowPath(changed, pattern)
    )
  );

// A workflow without this gate builds whenever it starts.
const gatedApp = (file) =>
  workflows[file].jobs['affected-gate']?.steps.find(
    (step) => step.uses === './.github/actions/affected-gate'
  ).with.app;

const gateRuns = (app, files) =>
  app === undefined ||
  decide({
    eventName: 'push',
    ref: 'refs/heads/main',
    apps: app,
    result: affectedResult(
      buildPlan({
        files,
        graph: {
          dirs: [`apps/${app}`, 'packages/ui'],
          dependents: new Map([['packages/ui', new Set([`apps/${app}`])]]),
        },
      })
    ),
  }).run;

for (const file of buildOnly) {
  test(`${file}: workflow settings alone start no build on main`, () => {
    const app = gatedApp(file);
    const appFile = `apps/${app ?? file.replace('-cloudflare.yaml', '')}/src/page.tsx`;
    assert.equal(workflows[file].on.push.branches.join(), 'main');
    assert.equal(starts(file, 'push', [settings]), false);
    assert.equal(starts(file, 'pull_request', [settings]), true);
    assert.equal(starts(file, 'push', [settings, appFile]), true);
    assert.equal(gateRuns(app, [settings, appFile]), true);
    assert.equal(
      starts(file, 'push', [settings, sharedFile]),
      starts(file, 'push', [sharedFile])
    );
    assert.equal(gateRuns(app, [settings, sharedFile]), true);
    // The other shared inputs still start every build.
    for (const shared of ['bun.lock', 'turbo.json', 'tuturuuu.ts'])
      assert.equal(starts(file, 'push', [settings, shared]), true, shared);
  });
}

test('a shared package still starts the apps that use it', () => {
  const started = buildOnly.filter((file) =>
    starts(file, 'push', [settings, sharedFile])
  );
  assert.deepEqual(started, buildOnly);
});

for (const file of alwaysStarted) {
  test(`${file}: workflow settings alone still start its main run`, () => {
    assert.equal(starts(file, 'push', [settings]), true);
  });
}

test('the Calendar job leaves Web and Tasks tests to Test only on a first main run without staging publication', () => {
  const { steps } =
    workflows['mail-calendar-tasks-builds.yaml'].jobs['calendar-native'];
  const command = (run) => steps.find((step) => step.run === run);
  const calendar = command('bun run --cwd apps/calendar test');
  assert.ok(calendar);
  assert.equal(calendar.if, undefined);
  const main = {
    github: {
      event_name: 'push',
      ref: 'refs/heads/main',
      run_attempt: 1,
    },
    vars: { WAVE1_STAGING_PUBLISH_ENABLED: 'false' },
  };
  const github = (change) => ({
    ...main,
    github: { ...main.github, ...change },
  });
  for (const run of [
    'bun run --cwd apps/web test',
    'bun run --cwd packages/tasks-ui test',
  ]) {
    const step = command(run);
    assert.ok(step, run);
    assert.equal(step['continue-on-error'], undefined);
    const runs = (context) => Boolean(evaluateExpression(step.if, context));
    assert.equal(runs(main), false);
    for (const context of [
      github({ run_attempt: 2 }),
      github({ event_name: 'pull_request', ref: 'refs/pull/1/merge' }),
      github({ event_name: 'workflow_dispatch' }),
      github({ ref: 'refs/heads/production' }),
      { ...main, vars: { WAVE1_STAGING_PUBLISH_ENABLED: 'true' } },
      { ...main, vars: { WAVE1_STAGING_PUBLISH_ENABLED: '' } },
      { ...main, vars: {} },
    ])
      assert.equal(runs(context), true, JSON.stringify(context));
  }
});

test('Test runs whole suites for every queue run', () => {
  const { jobs } = workflows['turbo-unit-tests.yaml'];
  const shards = Object.values(jobs).flatMap((job) =>
    (job.steps ?? []).filter((step) => step.env?.UNIT_TEST_REUSE)
  );
  assert.equal(shards.length, 2);
  for (const step of shards)
    for (const mode of ['compare', 'reuse'])
      assert.equal(
        evaluateExpression(step.env.UNIT_TEST_REUSE, {
          github: {
            event_name: 'merge_group',
            ref: 'refs/heads/gh-readonly-queue/main/pr-1',
            run_attempt: 1,
          },
          vars: { UNIT_TEST_REUSE: mode },
        }),
        ''
      );
});
