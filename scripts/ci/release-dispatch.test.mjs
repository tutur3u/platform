import assert from 'node:assert/strict';
import test from 'node:test';
import { CATALOG_BY_APP } from './main-follow-catalog.mjs';
import { planReleaseDispatch } from './release-dispatch.mjs';
import { releaseTagGaps } from './release-tag-admission.mjs';
import { RELEASE_GATE_WORKFLOWS } from './release-tip.mjs';
import workflowYaml from './workflow-yaml-test-helper.js';

const parsed = new Map();
const cachedWorkflow = (name) => {
  if (!parsed.has(name)) parsed.set(name, workflowYaml.readWorkflow(name));
  return parsed.get(name);
};

const repository = { full_name: 'tutur3u/platform' };
const SHA = 'b'.repeat(40);
const OTHER = 'c'.repeat(40);
const tagFor = (app) => `release/${app}/${SHA.slice(0, 12)}`;
const TAG = tagFor('chat');

const gateRun = (overrides = {}) => ({
  id: 7,
  run_number: 3,
  run_attempt: 1,
  head_branch: 'main',
  event: 'push',
  head_sha: SHA,
  repository,
  head_repository: repository,
  status: 'completed',
  conclusion: 'success',
  ...overrides,
});

// tasks-cloudflare.yaml publishes only Tasks, so its runs identify the app.
const priorDispatch = (overrides = {}) => ({
  id: 42,
  path: '.github/workflows/tasks-cloudflare.yaml',
  event: 'workflow_dispatch',
  head_branch: 'main',
  head_sha: SHA,
  repository,
  head_repository: repository,
  status: 'completed',
  conclusion: 'failure',
  ...overrides,
});

const LIVE = 'a'.repeat(40);
const COMPARE = `repos/tutur3u/platform/compare/${LIVE}...${SHA}?per_page=1&page=2`;
const compare = (overrides = {}) => ({
  status: 'ahead',
  ahead_by: 1,
  behind_by: 0,
  total_commits: 1,
  base_commit: { sha: LIVE },
  merge_base_commit: { sha: LIVE },
  commits: [],
  ...overrides,
});

/**
 * GitHub reads: gate runs per workflow, the comparison with the live commit, an
 * optional tag commit, run 42.
 */
function github({
  app = 'chat',
  red = [],
  tagAt = null,
  run = priorDispatch(),
  ahead = compare(),
} = {}) {
  return ([, path]) => {
    if (path === COMPARE) return ahead;
    const gate = /\/workflows\/([^/]+)\/runs\?head_sha=/u.exec(path);
    if (gate) {
      return {
        workflow_runs: [
          gateRun(red.includes(gate[1]) ? { conclusion: 'cancelled' } : {}),
        ],
      };
    }
    if (path.endsWith(`/git/ref/tags/${tagFor(app)}`)) {
      if (!tagAt) throw new Error('HTTP 404');
      return {
        ref: `refs/tags/${tagFor(app)}`,
        object: { type: 'commit', sha: tagAt },
      };
    }
    if (path.endsWith('/actions/runs/42')) return run;
    throw new Error(`Unexpected read: ${path}`);
  };
}

const plan = (options = {}, admits = () => {}) =>
  planReleaseDispatch({
    app: options.app ?? 'chat',
    sha: SHA,
    gh: github(options),
    admits,
    live: options.live ?? (options.rerun ? undefined : LIVE),
    rerunRunId: options.rerun,
    readWorkflow: options.readWorkflow ?? cachedWorkflow,
  });

test('a red gate at the SHA refuses before any dispatch is planned', () => {
  for (const workflow of RELEASE_GATE_WORKFLOWS) {
    const result = plan({ red: [workflow], tagAt: SHA });
    assert.equal(result.kind, 'refuse', workflow);
    assert.match(result.reason, new RegExp(workflow.replace('.', '\\.'), 'u'));
  }
});

test('publisher admission refusal refuses the dispatch', () => {
  const result = plan({ tagAt: SHA }, () => {
    throw new Error('Exact-source Test evidence is required');
  });
  assert.equal(result.kind, 'refuse');
  assert.match(result.reason, /Exact-source Test evidence/u);
});

test('an existing release tag at the SHA dispatches on that tag', () => {
  const result = plan({ tagAt: SHA });
  assert.equal(result.kind, 'tag');
  assert.deepEqual(result.args.slice(0, 7), [
    'workflow',
    'run',
    'satellite-workers-production.yaml',
    '--repo',
    'tutur3u/platform',
    '--ref',
    `refs/tags/${TAG}`,
  ]);
  assert.ok(result.args.includes(`source_sha=${SHA}`));
  assert.ok(result.args.includes('app=chat'));
  assert.ok(result.args.includes('release=true'));
  assert.ok(result.args.includes(`observed_current_sha=${LIVE}`));
  assert.equal(result.createTag, undefined);
});

test('a missing release tag is created at the SHA before the dispatch', () => {
  const result = plan();
  assert.equal(result.kind, 'tag');
  assert.deepEqual(result.createTag, [
    'api',
    'repos/tutur3u/platform/git/refs',
    '-f',
    `ref=refs/tags/${TAG}`,
    '-f',
    `sha=${SHA}`,
  ]);
  assert.ok(result.args.includes(`refs/tags/${TAG}`));
});

test('a SHA that is live, or not newer than the live one, is refused', () => {
  const same = plan({ live: SHA });
  assert.equal(same.kind, 'refuse');
  assert.match(same.reason, /already live/u);
  for (const ahead of [
    compare({ status: 'behind', ahead_by: 0, behind_by: 1, total_commits: 0 }),
    compare({ status: 'diverged', behind_by: 2 }),
    { message: 'Not Found' },
  ]) {
    const result = plan({ ahead });
    assert.equal(result.kind, 'refuse');
    assert.match(result.reason, /not newer than the live commit/u);
  }
});

test('a workflow that skips the build or publish on the tag is refused', () => {
  const broken = (file, change) => (name) => {
    const workflow = structuredClone(cachedWorkflow(name));
    if (name === file) change(workflow.jobs);
    return workflow;
  };
  const mainOnly = "github.ref == 'refs/heads/main'";
  for (const [file, job] of [
    ['mail-calendar-tasks-builds.yaml', 'tasks-cutover-artifact'],
    ['tasks-cloudflare.yaml', 'publish'],
  ]) {
    const result = plan({
      app: 'tasks',
      readWorkflow: broken(file, (jobs) => {
        jobs[job].if = mainOnly;
      }),
    });
    assert.equal(result.kind, 'refuse', job);
    assert.match(result.reason, new RegExp(`skips jobs.*${job}`, 'u'));
  }
  const step = plan({
    app: 'tasks',
    readWorkflow: broken('mail-calendar-tasks-builds.yaml', (jobs) => {
      jobs['tasks-cutover-artifact'].env.TRUSTED = `\${{ ${mainOnly} }}`;
    }),
  });
  assert.equal(step.kind, 'refuse');
  assert.match(step.reason, /Require the production public inputs/u);
  const unreadable = plan({
    readWorkflow: () => {
      throw new Error('HTTP 404');
    },
  });
  assert.equal(unreadable.kind, 'refuse');
  assert.match(unreadable.reason, /cannot check the workflow/u);
});

test('every app a person can start on a tag runs the same jobs as on main', () => {
  for (const app of Object.keys(CATALOG_BY_APP)) {
    const { workflow, inputs } = CATALOG_BY_APP[app];
    assert.deepEqual(
      releaseTagGaps({
        app,
        sha: SHA,
        workflow,
        inputs: inputs(SHA),
        readWorkflow: cachedWorkflow,
      }),
      [],
      app
    );
  }
});

test('a control Worker is started on a tag only by the driver', () => {
  const result = plan({ app: 'coordination' });
  assert.equal(result.kind, 'refuse');
  assert.match(result.reason, /only the main-follow driver/u);
});

test('a start names either the live commit or a run to repeat', () => {
  assert.throws(() => plan({ app: 'tasks', live: LIVE, rerun: 42 }), /either/u);
});

test('a tag at another commit is not used', () => {
  const result = plan({ tagAt: OTHER });
  assert.equal(result.kind, 'refuse');
  assert.match(result.reason, /exists at another commit/u);
  assert.equal(plan({ app: 'tasks', tagAt: OTHER, rerun: 42 }).kind, 'rerun');
});

test('a failed main dispatch whose source is the SHA can be rerun', () => {
  const result = plan({ app: 'tasks', rerun: 42 });
  assert.equal(result.kind, 'rerun');
  assert.deepEqual(result.args, [
    'run',
    'rerun',
    '42',
    '--repo',
    'tutur3u/platform',
  ]);
});

test('a rerun is refused unless the run is that publisher at that SHA', () => {
  for (const [label, run] of [
    ['other SHA', priorDispatch({ head_sha: OTHER })],
    [
      'other workflow',
      priorDispatch({ path: '.github/workflows/mastermind-cloudflare.yaml' }),
    ],
    ['push event', priorDispatch({ event: 'push' })],
    ['tag ref', priorDispatch({ head_branch: TAG })],
    ['running', priorDispatch({ status: 'in_progress', conclusion: null })],
    ['succeeded', priorDispatch({ conclusion: 'success' })],
    ['fork', priorDispatch({ repository: { full_name: 'someone/platform' } })],
    [
      'fork head',
      priorDispatch({ head_repository: { full_name: 'someone/platform' } }),
    ],
  ]) {
    assert.equal(plan({ app: 'tasks', rerun: 42, run }).kind, 'refuse', label);
  }
});

test('a rerun is refused for a workflow that publishes several apps', () => {
  // The runs API does not return dispatch inputs, so a failed serving or
  // satellite run at this SHA may have been another app's or another mode's.
  for (const [app, path] of [
    ['chat', '.github/workflows/satellite-workers-production.yaml'],
    ['roadmap', '.github/workflows/serving-workers-production.yaml'],
    ['mail', '.github/workflows/wave1-native-production.yaml'],
  ]) {
    const result = plan({ app, rerun: 42, run: priorDispatch({ path }) });
    assert.equal(result.kind, 'refuse', app);
    assert.match(result.reason, /publishes several apps/u);
  }
});

test('a tag dispatch names the fully qualified tag ref', () => {
  // An unqualified name would resolve a same-named branch first.
  for (const app of ['chat', 'roadmap', 'mail', 'tasks', 'mastermind']) {
    const result = plan({ app, tagAt: SHA });
    const ref = result.args[result.args.indexOf('--ref') + 1];
    assert.equal(ref, `refs/tags/${tagFor(app)}`, app);
  }
});

test('without a live commit or a rerun the helper refuses rather than dispatch on main', () => {
  const result = planReleaseDispatch({
    app: 'chat',
    sha: SHA,
    gh: github({ tagAt: SHA }),
    admits: () => {},
  });
  assert.equal(result.kind, 'refuse');
  assert.match(result.reason, /main dispatch would bind the current main tip/u);
});

test('no planned command ever targets main', () => {
  for (const options of [
    {},
    { tagAt: SHA },
    { tagAt: OTHER },
    { rerun: 42 },
    { app: 'tasks', rerun: 42 },
  ]) {
    const result = plan(options);
    const args = result.args ?? [];
    assert.ok(!args.includes('main'), JSON.stringify(options));
    assert.ok(!args.some((arg) => arg.includes('refs/heads/')));
  }
});

test('unknown apps and short SHAs are rejected', () => {
  assert.throws(() =>
    planReleaseDispatch({
      app: 'web',
      sha: SHA,
      gh: github(),
      admits: () => {},
    })
  );
  assert.throws(() =>
    planReleaseDispatch({
      app: 'chat',
      sha: 'abc',
      gh: github(),
      admits: () => {},
    })
  );
});
