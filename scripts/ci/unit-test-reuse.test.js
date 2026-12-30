const assert = require('node:assert/strict');
const { generateKeyPairSync } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { newestResults } = require('./unit-test-fetch');
const { client } = require('./unit-test-github');
const { publish } = require('./unit-test-publish');
const { prepare, roleOf } = require('./unit-test-shard');
const { lifetimeMs, open, seal } = require('./unit-test-store');
const { joinCandidates, joinEvidence, watch } = require('./unit-test-watch');

const pair = generateKeyPairSync('ed25519');
const key = pair.privateKey.export({ format: 'pem', type: 'pkcs8' });
const publicKey = pair.publicKey.export({ format: 'pem', type: 'spki' });
const now = Date.parse('2026-01-02T00:00:00Z');
const commit = 'c'.repeat(40);
const one = '1'.repeat(64);
const two = '2'.repeat(64);
const cite = 'packages/cite';
const result = (digest = one, files = { 'clover.xml': '<x/>' }) => ({
  task: 'test',
  part: '1/1',
  digest,
  files,
});
const sealed = (changes = {}) =>
  Buffer.from(
    seal({
      run: 50,
      commit,
      good: true,
      reason: '',
      results: { [cite]: result() },
      key,
      now,
      ...changes,
    })
  );

test('results need the right key, kind and age', () => {
  const read = (data, at = now, reader = publicKey) => open(data, reader, at);
  assert.equal(read(sealed()).results[cite].digest, one);
  assert.throws(() => read(sealed(), now + lifetimeMs), /Expired/);
  assert.throws(() => read(sealed(), now - 6 * 60 * 1000), /Expired/);
  const other = generateKeyPairSync('ed25519').publicKey;
  assert.throws(
    () => read(sealed(), now, other.export({ format: 'pem', type: 'spki' })),
    /signature/
  );
  assert.throws(() => read(sealed(), now, ''), /signature/);
  const changed = sealed().toString().replace(one, two);
  assert.throws(() => read(Buffer.from(changed)), /signature/);
});

test('only known coverage files and task names can be signed', () => {
  for (const [dir, bad] of [
    [cite, result(one, { '../x': '' })],
    [cite, result(one, { 'index.html': '' })],
    [cite, result(one, {})],
    [cite, result('short')],
    [cite, { ...result(), part: '1/4' }],
    [cite, { ...result(), task: 'build' }],
    ['packages/../x', result()],
    ['scripts/ci', result()],
  ])
    assert.throws(() => sealed({ results: { [dir]: bad } }), /Invalid|Missing/);
});

const entry = (id, changes = {}) => ({
  id,
  name: 'unit-test-results',
  expired: false,
  created_at: new Date(now).toISOString(),
  workflow_run: {
    id,
    head_branch: 'main',
    head_sha: commit,
    repository_id: 1,
    head_repository_id: 1,
  },
  ...changes,
});
const github = ({
  stops = [],
  results = [entry(50)],
  finished = 50,
  data,
}) => ({
  mainArtifacts: async (name) => ({
    own: name === 'unit-test-stop' ? stops : results,
    all: [],
    complete: true,
  }),
  newestFinishedRun: async () => (finished ? { id: finished } : undefined),
  download: async () => data ?? sealed(),
});

test('a pull request reads only the newest good verdict', async () => {
  const read = (options) =>
    newestResults({ github: github(options), publicKey, now });
  assert.equal((await read({})).content.run, '50');
  // A newer run may already have signed while its last job still runs.
  assert.equal((await read({ finished: 49 })).content.run, '50');
  for (const [options, message] of [
    [{ finished: 51 }, /left no watcher result/],
    [{ finished: 0 }, /No finished run/],
    [{ results: [] }, /left no watcher result/],
    [{ stops: [entry(40)] }, /stopped/],
    [{ data: sealed({ good: false, reason: 'x', results: {} }) }, /Watcher: x/],
    [{ data: sealed({ run: 49 }) }, /another run/],
    [{ data: sealed({ commit: 'd'.repeat(40) }) }, /another run/],
    [{ data: sealed({ now: now - lifetimeMs }) }, /Expired/],
  ])
    await assert.rejects(read(options), message);
});

test('artifacts of forks and other branches are ignored', async () => {
  const run = entry(1).workflow_run;
  const artifacts = [
    entry(50),
    entry(60, { workflow_run: { ...run, id: 60, head_repository_id: 2 } }),
    entry(61, { workflow_run: { ...run, id: 61, head_branch: 'feat/x' } }),
    entry(62, { expired: true }),
    entry(63, { name: 'unit-test-results-x' }),
  ];
  const send = async () =>
    new Response(JSON.stringify({ artifacts, total_count: 200 }));
  const list = await client('token', send).mainArtifacts('unit-test-results');
  assert.deepEqual(
    list.own.map(({ id }) => id),
    [50]
  );
  assert.equal(list.complete, false);
  const failing = async () => new Response('', { status: 403 });
  await assert.rejects(client('t', failing).mainArtifacts('x'), /403/);
});

const evidence = (code, digest = one, role = 'main') => ({
  role,
  results: { [cite]: { digest, code } },
});
const watched = (options) =>
  watch({
    evidence: [evidence(0)],
    candidate: { results: { [cite]: result() } },
    github: github({}),
    publicKey,
    now,
    ...options,
  });

test('a result is signed only if the shard passed the same digest', async () => {
  assert.deepEqual((await watched({})).results, { [cite]: result() });
  for (const options of [
    { evidence: [evidence(0, two)] },
    { evidence: [evidence(1, two)] },
    { evidence: [{ role: 'main', results: {} }] },
    { candidate: undefined },
  ]) {
    const verdict = await watched(options);
    assert.equal(verdict.good, true);
    assert.deepEqual(verdict.results, {});
  }
  await assert.rejects(watched({ evidence: [evidence(null)] }), /No result/);
  assert.throws(() => joinEvidence([evidence(0), evidence(0)]), /Two results/);
  assert.throws(
    () => joinEvidence([evidence(0, one, 'pull request')]),
    /not from main/
  );
});

test('the recording machines share all allowed tasks', () => {
  const { allowed } = require('./unit-test-inputs');
  const { shareOf } = require('./unit-test-record');
  const { readWorkflow } = require('./workflow-yaml-test-helper');
  const { strategy, steps } = readWorkflow('turbo-unit-tests.yaml').jobs[
    'record-unit-tests'
  ];
  const { RECORDERS } = steps.find(({ env }) => env?.RECORDERS).env;
  assert.equal(strategy.matrix.recorder.length, Number(RECORDERS));
  const root = path.resolve(__dirname, '../..');
  const shares = strategy.matrix.recorder.map((index) =>
    shareOf(index, Number(RECORDERS), root)
  );
  assert.deepEqual(shares.flat().sort(), [...allowed].sort());
  assert.ok(shares.every((share) => share.length));
  const offer = (dir) => ({ results: { [dir]: result() } });
  assert.deepEqual(
    Object.keys(joinCandidates([offer(cite), offer('packages/apis')]).results),
    [cite, 'packages/apis']
  );
  assert.deepEqual(joinCandidates([]), { results: {} });
  assert.throws(() => joinCandidates([offer(cite), offer(cite)]), /twice/);
});

test('a planted wrong result is found and stops reuse', async () => {
  const failed = { evidence: [evidence(1)] };
  const verdict = await watched(failed);
  assert.equal(verdict.good, false);
  assert.equal(verdict.stop, true);
  assert.deepEqual(verdict.results, {});
  assert.match(verdict.reason, /packages\/cite passed in run 50/);
  // Expired results cannot reach a pull request any more.
  const later = await watched({ ...failed, now: now + lifetimeMs });
  assert.equal(later.stop, false);
  // An answer that is missing is not a good answer.
  const broken = { ...github({}), download: async () => sealed().fill(0) };
  await assert.rejects(watched({ ...failed, github: broken }));
  const cut = {
    ...github({}),
    mainArtifacts: async () => ({ own: [], all: [entry(1)], complete: false }),
  };
  await assert.rejects(watched({ ...failed, github: cut }), /Not all/);
});

test('only the first attempt of a push to main signs', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'unit-test-publish-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const verdict = (value) =>
    fs.writeFileSync(path.join(dir, 'verdict.json'), JSON.stringify(value));
  verdict({ good: true, reason: '', results: { [cite]: result() } });
  const env = {
    GITHUB_REPOSITORY: 'tutur3u/platform',
    GITHUB_EVENT_NAME: 'push',
    GITHUB_REF: 'refs/heads/main',
    GITHUB_RUN_ATTEMPT: '1',
    GITHUB_RUN_ID: '50',
    GITHUB_SHA: commit,
    SNAPSHOT_SIGNING_KEY: key,
    UNIT_TEST_PUBLIC_KEY: publicKey,
  };
  for (const changes of [
    { GITHUB_RUN_ATTEMPT: '2' },
    { GITHUB_REF: 'refs/heads/land/x' },
    { GITHUB_EVENT_NAME: 'workflow_dispatch' },
    { GITHUB_REPOSITORY: 'someone/platform' },
  ])
    assert.throws(
      () => publish({ env: { ...env, ...changes }, now, dir }),
      /first attempt/
    );
  publish({ env, now, dir });
  const read = (name) =>
    open(fs.readFileSync(path.join(dir, name)), publicKey, now);
  assert.deepEqual(read('results.json').results, { [cite]: result() });
  assert.equal(read('index.json').results[cite].digest, one);
  assert.equal(read('index.json').results[cite].files, undefined);
  verdict({ good: false, reason: 'x', results: { [cite]: result() } });
  assert.throws(() => publish({ env, now, dir }), /without a good verdict/);
});

// A checkout with one allowed workspace per lane and one other per lane.
function checkout(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'unit-test-shard-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  };
  write('package.json', '{}');
  write('.gitignore', '.turbo\ncoverage\nbun\nevent.json\n');
  for (const name of ['cite', 'apis', 'x', 'y'])
    write(
      `packages/${name}/package.json`,
      JSON.stringify({ name, scripts: { test: 'vitest run' } })
    );
  const git = (...args) =>
    execFileSync(
      'git',
      ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args],
      { cwd: root, stdio: 'pipe' }
    );
  git('init', '-q');
  git('add', '-A');
  git('commit', '-qm', 'x', '--no-verify');
  fs.writeFileSync(path.join(root, 'bun'), '', { mode: 0o755 });
  const repo = { full_name: 'tutur3u/platform' };
  write(
    'event.json',
    JSON.stringify({
      repository: repo,
      pull_request: {
        number: 7,
        head: { repo },
        base: { repo, ref: 'main' },
        user: { login: 'author' },
      },
    })
  );
  const common = {
    PATH: root + path.delimiter + process.env.PATH,
    HOME: root,
    GITHUB_REPOSITORY: repo.full_name,
    GITHUB_ACTOR: 'author',
    GITHUB_TRIGGERING_ACTOR: 'author',
    GITHUB_RUN_ATTEMPT: '1',
    GITHUB_EVENT_PATH: path.join(root, 'event.json'),
    UNIT_TEST_PUBLIC_KEY: publicKey,
    SECRET_VALUE: 'hidden',
  };
  const main = {
    ...common,
    GITHUB_EVENT_NAME: 'push',
    GITHUB_REF: 'refs/heads/main',
    GITHUB_SHA: commit,
    GITHUB_WORKFLOW_SHA: commit,
  };
  const pull = {
    ...common,
    GITHUB_EVENT_NAME: 'pull_request',
    GITHUB_REF: 'refs/pull/7/merge',
  };
  const shard = {
    packages: ['cite', 'x', 'apis', 'y'],
    lanes: [
      ['cite', 'x'],
      ['apis', 'y'],
    ],
  };
  const toolchain = {
    node: 'a',
    bun: 'b',
    platform: 'c',
    arch: 'd',
    image: 'e',
  };
  const lines = [];
  const log = (line) => lines.push(line);
  const start = (env) => prepare({ root, shard, env, toolchain, log });
  const summary = (codes) =>
    write(
      '.turbo/runs/1.json',
      JSON.stringify({
        tasks: Object.entries(codes).map(([directory, exitCode]) => ({
          task: 'test',
          directory,
          cache: { status: 'MISS' },
          execution: { exitCode },
        })),
      })
    );
  const outcome = () => {
    const file = path.join(root, '.turbo/unit-tests/evidence.json');
    const found = JSON.parse(fs.readFileSync(file, 'utf8'));
    fs.rmSync(file);
    return found;
  };
  return { root, write, main, pull, start, summary, outcome, lines };
}

const filters = (command) =>
  command
    ?.filter((arg) => arg.startsWith('--filter='))
    .map((arg) => arg.slice(9));

test('main runs every allowed task itself, in the fixed environment', (t) => {
  const { main, start, summary, outcome, write } = checkout(t);
  write('.turbo/unit-tests/results.json', 'not even read');
  const reuse = start({ ...main, UNIT_TEST_REUSE: 'reuse' });
  assert.deepEqual(reuse.commands.map(filters), [['cite'], ['apis']]);
  assert.ok(reuse.commands[0].includes('--force'));
  assert.deepEqual(reuse.shard.lanes, [['x'], ['y']]);
  assert.equal(reuse.env.SECRET_VALUE, undefined);
  assert.equal(reuse.env.GITHUB_REF, undefined);
  summary({ 'packages/cite': 0, 'packages/apis': 1 });
  reuse.finish();
  const { role, results } = outcome();
  assert.equal(role, 'main');
  assert.equal(results['packages/cite'].code, 0);
  assert.equal(results['packages/apis'].code, 1);
});

test('a pull request compares first and skips only equal digests', (t) => {
  const { root, main, pull, start, summary, outcome, write, lines } =
    checkout(t);
  const passed = { 'packages/cite': 0, 'packages/apis': 0 };
  start({ ...main, UNIT_TEST_REUSE: 'compare' }).finish();
  const { digest } = outcome().results['packages/cite'];
  const store = (value) =>
    write(
      '.turbo/unit-tests/results.json',
      sealed({
        now: Date.now(),
        results: { [cite]: result(value), 'packages/apis': result(two) },
      })
    );
  store(digest);
  const compare = start({ ...pull, UNIT_TEST_REUSE: 'compare' });
  assert.deepEqual(compare.commands.map(filters), [['cite'], ['apis']]);
  summary({ ...passed, 'packages/cite': 1 });
  compare.finish();
  assert.ok(
    lines.some((line) => /Stored unit test result was wrong/.test(line))
  );
  assert.equal(outcome().results[cite].known, true);

  const reuse = start({ ...pull, UNIT_TEST_REUSE: 'reuse' });
  assert.deepEqual(reuse.commands.map(filters), [undefined, ['apis']]);
  assert.deepEqual(reuse.shard.lanes, [['x'], ['y']]);
  const restored = path.join(root, cite, 'coverage');
  assert.deepEqual(fs.readdirSync(restored), ['clover.xml']);
  assert.ok(
    lines.some((line) => line.includes(`main run 50, commit ${commit}`))
  );
  fs.rmSync(restored, { recursive: true });

  store(two);
  const other = start({ ...pull, UNIT_TEST_REUSE: 'reuse' });
  assert.deepEqual(other.commands.map(filters), [['cite'], ['apis']]);
  write('.turbo/unit-tests/results.json', 'damaged');
  const damaged = start({ ...pull, UNIT_TEST_REUSE: 'reuse' });
  assert.deepEqual(damaged.commands.map(filters), [['cite'], ['apis']]);
});

test('queue, landing, release, retried and foreign runs do not take part', (t) => {
  const { root, main, pull, start, write } = checkout(t);
  const on = { UNIT_TEST_REUSE: 'reuse' };
  for (const env of [
    pull,
    main,
    { ...pull, ...on, UNIT_TEST_REUSE: 'yes' },
    { ...pull, ...on, GITHUB_RUN_ATTEMPT: '2' },
    { ...main, ...on, GITHUB_RUN_ATTEMPT: '2' },
    { ...main, ...on, GITHUB_REF: 'refs/heads/land/x' },
    { ...main, ...on, GITHUB_REF: 'refs/heads/production' },
    { ...main, ...on, GITHUB_EVENT_NAME: 'workflow_dispatch' },
    { ...pull, ...on, GITHUB_ACTOR: 'dependabot[bot]' },
  ])
    assert.equal(start(env), undefined);
  const repo = { full_name: 'tutur3u/platform' };
  const queue = {
    repository: repo,
    merge_group: { base_ref: 'refs/heads/main', base_sha: commit },
  };
  assert.equal(
    roleOf(
      {
        ...pull,
        ...on,
        GITHUB_EVENT_NAME: 'merge_group',
        GITHUB_REF: 'refs/heads/gh-readonly-queue/main/pr-1',
      },
      queue
    ),
    undefined
  );
  const event = JSON.parse(fs.readFileSync(pull.GITHUB_EVENT_PATH, 'utf8'));
  event.pull_request.head.repo = { full_name: 'someone/platform' };
  assert.equal(roleOf({ ...pull, ...on }, event), undefined);
  // A checkout that differs from its commit has no digest.
  write('packages/x/package.json', '{"name":"x"}');
  assert.equal(start({ ...pull, ...on }), undefined);
  assert.ok(fs.existsSync(root));
});

test('the workflow admits only main pushes and own pull requests', () => {
  const { evaluateExpression } = require('./github-expression-test-helper');
  const { readWorkflow } = require('./workflow-yaml-test-helper');
  const { jobs } = readWorkflow('turbo-unit-tests.yaml');
  const repository = 'tutur3u/platform';
  const done = {
    result: 'success',
    outputs: {
      code: 'true',
      should_run: 'true',
      run_checks: 'true',
      verdict: '1',
    },
  };
  const needs = Object.fromEntries(Object.keys(jobs).map((id) => [id, done]));
  const pull = {
    draft: false,
    labels: [],
    head: { repo: { full_name: repository } },
  };
  const push = { event_name: 'push', ref: 'refs/heads/main', event: {} };
  const request = {
    event_name: 'pull_request',
    ref: 'refs/pull/1/merge',
    event: { pull_request: pull },
  };
  const active = (github, mode = 'compare') => {
    const context = {
      github: {
        repository,
        actor: 'a',
        triggering_actor: 'a',
        run_attempt: 1,
        ...github,
      },
      vars: {
        UNIT_TEST_REUSE: mode,
        TURBO_UNIT_TEST_PUBLIC_KEY: mode && 'key',
      },
      needs,
    };
    return [
      ...[
        'record-unit-tests',
        'watch-unit-tests',
        'publish-snapshots',
        'fetch-snapshots',
      ].filter((id) => evaluateExpression(jobs[id].if, context)),
      ...['test-shards', 'test-shards-pr'].filter((id) =>
        evaluateExpression(
          jobs[id].steps.find(({ name }) => name === 'Test').env
            .UNIT_TEST_REUSE,
          context
        )
      ),
    ];
  };
  const onMain = [
    'record-unit-tests',
    'watch-unit-tests',
    'publish-snapshots',
    'test-shards',
  ];
  assert.deepEqual(active(push), onMain);
  assert.deepEqual(active(request), ['fetch-snapshots', 'test-shards-pr']);
  assert.deepEqual(active(push, ''), []);
  assert.deepEqual(active(request, ''), []);
  for (const github of [
    { ...push, run_attempt: 2 },
    { ...request, run_attempt: 2 },
    { ...push, event_name: 'workflow_dispatch' },
    { ...push, ref: 'refs/heads/land/x' },
    { ...push, ref: 'refs/heads/release-please--branches--main' },
    {
      ...push,
      event_name: 'merge_group',
      ref: 'refs/heads/gh-readonly-queue/main/x',
    },
  ])
    assert.deepEqual(active(github), []);
  assert.doesNotMatch(JSON.stringify(jobs['watch-unit-tests']), /secrets\./);
});
