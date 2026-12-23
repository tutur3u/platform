import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { planReleaseDispatch } from './release-dispatch.mjs';
import { RELEASE_GATE_WORKFLOWS } from './release-tip.mjs';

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

const switchLine = (value) =>
  `      DEPLOY_COORDINATOR_MAIN_FOLLOW_ENABLED: bindings.text('${value}'),`;
const encoded = (text) => ({
  encoding: 'base64',
  content: Buffer.from(text).toString('base64'),
});
const configFile = (...lines) =>
  encoded(['    env: {', ...lines, '    },'].join('\n'));
const MAIN_FOLLOW_ON = configFile(switchLine('true'));
const MAIN_FOLLOW_OFF = configFile(switchLine('false'));

/**
 * GitHub reads: main's coordinator config, gate runs per workflow, an optional
 * tag commit, run 42.
 */
function github({
  app = 'chat',
  red = [],
  tagAt = null,
  run = priorDispatch(),
  config = MAIN_FOLLOW_ON,
  reads = [],
} = {}) {
  return ([, path]) => {
    reads.push(path);
    if (
      path ===
      'repos/tutur3u/platform/contents/apps/deploy-coordinator/cloudflare.config.ts?ref=main'
    ) {
      if (!config) throw new Error('HTTP 502');
      return config;
    }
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
    rerunRunId: options.rerun,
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
});

test('a tag at another commit is not used', () => {
  assert.equal(plan({ tagAt: OTHER }).kind, 'refuse');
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
  assert.equal(plan({ app: 'chat', tagAt: SHA, rerun: 42 }).kind, 'tag');
});

test('a tag dispatch names the fully qualified tag ref', () => {
  // An unqualified name would resolve a same-named branch first.
  for (const app of ['chat', 'roadmap', 'mail', 'tasks', 'mastermind']) {
    const result = plan({ app, tagAt: SHA });
    const ref = result.args[result.args.indexOf('--ref') + 1];
    assert.equal(ref, `refs/tags/${tagFor(app)}`, app);
  }
});

test('main-follow off refuses the tag route before any other read', () => {
  const reads = [];
  const result = plan({ tagAt: SHA, config: MAIN_FOLLOW_OFF, reads });
  assert.equal(result.kind, 'refuse');
  assert.match(result.reason, /main-follow is off/u);
  assert.equal(result.args, undefined);
  assert.equal(reads.length, 1);
  assert.equal(plan({ tagAt: SHA, config: MAIN_FOLLOW_ON }).kind, 'tag');
});

test('main-follow off never suggests the tag route', () => {
  // Without a tag, or with a run that does not record its app, the usual
  // refusals point at the tag, which the coordinator would refuse.
  for (const options of [{}, { rerun: 42 }]) {
    const result = plan({ ...options, config: MAIN_FOLLOW_OFF });
    assert.equal(result.kind, 'refuse');
    assert.match(result.reason, /main-follow is off/u);
  }
});

test('main-follow off keeps the rerun route and its checks', () => {
  const off = { app: 'tasks', rerun: 42, config: MAIN_FOLLOW_OFF };
  assert.equal(plan(off).kind, 'rerun');
  assert.equal(
    plan({ ...off, red: [RELEASE_GATE_WORKFLOWS[0]] }).kind,
    'refuse'
  );
  assert.equal(
    plan({ ...off, run: priorDispatch({ head_sha: OTHER }) }).kind,
    'refuse'
  );
  // A tag at the SHA takes precedence over a rerun, so it is refused too.
  const tagged = plan({ ...off, tagAt: SHA });
  assert.equal(tagged.kind, 'refuse');
  assert.match(tagged.reason, /main-follow is off/u);
});

test('an unreadable main-follow switch refuses the tag route', () => {
  for (const [label, config] of [
    ['failed read', null],
    ['other encoding', { encoding: 'none', content: '' }],
    ['missing', configFile()],
    ['commented out', configFile(`// ${switchLine('true').trim()}`)],
    ['repeated', configFile(switchLine('true'), switchLine('false'))],
  ]) {
    const result = plan({ tagAt: SHA, config });
    assert.equal(result.kind, 'refuse', label);
    assert.match(
      result.reason,
      /cannot confirm that main-follow is on/u,
      label
    );
  }
});

test('the switch is read from the checked-in coordinator config', () => {
  const source = readFileSync(
    new URL(
      '../../apps/deploy-coordinator/cloudflare.config.ts',
      import.meta.url
    ),
    'utf8'
  );
  const { kind, reason } = plan({ tagAt: SHA, config: encoded(source) });
  // Either value may be checked in; the line itself must stay readable.
  if (kind !== 'tag') assert.match(reason, /main-follow is off/u);
});

test('without a tag or a rerun the helper refuses rather than dispatch on main', () => {
  const result = plan();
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
    { tagAt: SHA, rerun: 42 },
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
