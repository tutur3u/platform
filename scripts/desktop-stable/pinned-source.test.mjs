import assert from 'node:assert/strict';
import test from 'node:test';
import { requirePinnedSource } from './pinned-source.mjs';
import {
  mainFixture,
  QUEUE_RUN,
  queueFixture,
  REFUSED,
  REUSE_REFUSED,
  reusedFixture,
  testAnswers,
} from '../ci/queue-test-proof-fixture.mjs';
const app = 'desktop';
const run = (sha, overrides = {}) => ({
  id: Number.parseInt(sha.slice(0, 6), 16),
  head_sha: sha,
  run_number: 5,
  run_attempt: 1,
  repository: { full_name: 'tutur3u/platform' },
  head_repository: { full_name: 'tutur3u/platform' },
  head_branch: 'main',
  event: 'push',
  status: 'completed',
  conclusion: 'success',
  ...overrides,
});

const live = '1'.repeat(40);
const source = '2'.repeat(40);
const dispatch = '3'.repeat(40);
const main = '4'.repeat(40);
const later = '5'.repeat(40);
const gates = [
  'security-checks.yaml',
  'type-check.yaml',
  'oxc-check.yaml',
  'turbo-unit-tests.yaml',
];
const commit = (sha, ...parents) => ({
  sha,
  parents: parents.map((id) => ({ sha: id })),
  commit: { committer: { date: new Date(Date.now() - 60_000).toISOString() } },
});
const historyPath = (sha) => `commits?sha=${sha}&per_page=100`;
const gatePath = (file) =>
  `actions/workflows/${file}/runs?event=push&branch=main&head_sha=${source}&per_page=100`;
async function fixture() {
  const data = new Map();
  const requests = [];
  const head = {
    ref: 'refs/heads/main',
    object: { type: 'commit', sha: main },
  };
  data.set('git/ref/heads/main', head);
  const rows = [
    commit(main, dispatch),
    commit(dispatch, source),
    commit(source, live),
    commit(live),
  ];
  data.set(historyPath(main), rows);
  data.set(historyPath(later), [commit(later, main), ...rows]);
  for (const [i, file] of gates.entries()) {
    const names = [
      ['Secret scan'],
      ['Type Check'],
      ['Oxfmt Format Check', 'Oxlint Lint Check'],
      ['Root script tests (24)', 'Unit Tests (24)'],
    ][i];
    const expected = [
      ['Scan for secrets'],
      ['Run type check'],
      ['Check Oxc formatting', 'Check Oxc linting'],
      [
        'Require all root script shards from one plan',
        'Require every unit-test shard',
      ],
    ];
    data.set('actions/runs/' + (100 + i) + '/attempts/1/jobs?per_page=100', {
      total_count: names.length,
      jobs: names.map((name, index) => ({
        name,
        run_id: 100 + i,
        head_sha: source,
        run_attempt: 1,
        status: 'completed',
        conclusion: 'success',
        steps: [
          {
            name: expected[i][index],
            status: 'completed',
            conclusion: 'success',
          },
        ],
      })),
    });
    if (i === 1) {
      const listing = data.get('actions/runs/101/attempts/1/jobs?per_page=100');
      listing.jobs.push({
        ...listing.jobs[0],
        conclusion: 'skipped',
        steps: [],
      });
      listing.total_count++;
    }
    data.set(gatePath(file), {
      total_count: 1,
      workflow_runs: [
        run(source, { id: 100 + i, path: `.github/workflows/${file}` }),
      ],
    });
  }
  const gh = (args) => {
    assert.equal(args.length, 2);
    assert.equal(args[0], 'api');
    const prefix = 'repos/tutur3u/platform/';
    assert(args[1].startsWith(prefix));
    const path = args[1].slice(prefix.length);
    requests.push(path);
    assert(data.has(path), 'Unexpected read ' + path);
    return structuredClone(data.get(path));
  };
  const input = { app, source, dispatch, gh };

  return { data, requests, head, rows, input };
}
test('only Desktop can use the local data check instead of server migration evidence', async () => {
  const { input, requests } = await fixture();
  for (const app of [
    'Desktop',
    'desktop-stable',
    'desktop/web',
    'web',
    undefined,
  ])
    assert.throws(() => requirePinnedSource({ ...input, app }), {
      code: 'PIN_INPUT',
    });
  assert.deepEqual(requests, []);
  const proof = requirePinnedSource(input);
  assert.equal(proof.migrationTree, null);
  assert.equal(
    proof.migrationCheck,
    'skipped-desktop-no-server-database-change'
  );
  assert.deepEqual(Object.keys(proof.gates), gates);
  assert.equal(requests.length, 10);
});
test('history follows the first parent across pages, excluding merged side parents and unconnected dispatches', async () => {
  const { input, rows, data } = await fixture();
  data.set(historyPath(main), rows.slice(0, 2));
  data.set(historyPath(source), rows.slice(2));
  assert.equal(requirePinnedSource(input).source, source);
  rows[1].parents = [{ sha: live }, { sha: source }];
  data.set(historyPath(main), rows);
  assert.throws(() => requirePinnedSource(input), { code: 'PIN_HISTORY' });
  rows[0].parents = [{ sha: source }, { sha: dispatch }];
  assert.throws(() => requirePinnedSource(input), { code: 'PIN_HISTORY' });
  assert.throws(() => requirePinnedSource({ ...input, dispatch: live }), {
    code: 'PIN_HISTORY',
  });
});

test('age is checked on the pinned commit, including invalid and future timestamps', async () => {
  const { input, rows } = await fixture();
  for (const date of [
    'invalid',
    new Date(Date.now() - 8 * 86400000).toISOString(),
    new Date(Date.now() + 86400000).toISOString(),
  ]) {
    rows[2].commit.committer.date = date;
    assert.throws(() => requirePinnedSource(input), { code: 'PIN_AGE' });
  }
});

test('each gate must prove the latest exact push on the platform main branch', async () => {
  const { input, data } = await fixture();
  for (const file of gates) {
    const path = gatePath(file);
    const good = data.get(path);
    const [green] = good.workflow_runs;
    for (const mutation of [
      { head_sha: main },
      { head_branch: 'production' },
      { event: 'workflow_dispatch' },
      { path: '.github/workflows/other.yaml' },
      { head_repository: { full_name: 'fork/platform' } },
      { status: 'in_progress' },
      { conclusion: 'skipped' },
      { run_attempt: 0 },
    ]) {
      data.set(path, {
        total_count: 1,
        workflow_runs: [{ ...green, ...mutation }],
      });
      assert.throws(() => requirePinnedSource(input), { code: 'PIN_GATE' });
    }
    for (const bad of [
      { total_count: 0, workflow_runs: [] },
      { total_count: 2, workflow_runs: [green] },
      { total_count: 2, workflow_runs: [green, { ...green }] },
      {
        total_count: 2,
        workflow_runs: [
          green,
          { ...green, run_attempt: 2, conclusion: 'failure' },
        ],
      },
    ]) {
      data.set(path, bad);
      assert.throws(() => requirePinnedSource(input), { code: 'PIN_GATE' });
    }
    data.set(path, good);
  }
  data.get(gatePath(gates[1])).workflow_runs[0].id = 100;
  assert.throws(() => requirePinnedSource(input), { code: 'PIN_GATE' });
});

test('a successful workflow cannot hide a skipped or empty required job', async () => {
  for (let i = 0; i < 4; i++) {
    const { input, data } = await fixture();
    const job = data.get(
      'actions/runs/' + (100 + i) + '/attempts/1/jobs?per_page=100'
    ).jobs[0];
    job.conclusion = 'skipped';
    assert.throws(() => requirePinnedSource(input), { code: 'PIN_GATE' });
    job.conclusion = 'success';
    job.steps = [];
    assert.throws(() => requirePinnedSource(input), { code: 'PIN_GATE' });
  }
});

test('required steps must be unique and completed, even when a job is green', async () => {
  for (let i = 0; i < gates.length; i++) {
    const { data, input } = await fixture();
    const listing = data.get(
      'actions/runs/' + (100 + i) + '/attempts/1/jobs?per_page=100'
    );
    for (const job of listing.jobs.filter(
      (row) => row.conclusion === 'success'
    )) {
      const [good] = job.steps;
      for (const invalid of [
        [good, { ...good }],
        [good, { ...good, conclusion: 'failure' }],
        [{ ...good, status: 'in_progress' }],
        [{ ...good, status: undefined }],
      ]) {
        job.steps = invalid;
        assert.throws(() => requirePinnedSource(input), { code: 'PIN_GATE' });
      }
      job.steps = [good];
    }
  }
});

test('Type Check requires exactly one successful run and one skipped job', async () => {
  const { data, input } = await fixture();
  const listing = data.get('actions/runs/101/attempts/1/jobs?per_page=100');
  const [green, skipped] = listing.jobs;
  const failed = { ...green, conclusion: 'failure' };
  for (const jobs of [
    [green, { ...green }],
    [green, failed],
    [failed, green],
    [green],
    [skipped],
    [skipped, { ...skipped }],
    [green, { ...skipped, status: 'in_progress' }],
  ]) {
    listing.jobs = jobs;
    listing.total_count = jobs.length;
    assert.throws(() => requirePinnedSource(input), { code: 'PIN_GATE' });
  }
});

async function unfinishedMain(change = () => {}, main = mainFixture) {
  const { input, data } = await fixture();
  const queue = queueFixture(source);
  const own = main(source);
  change(queue, own);
  for (const [path, answer] of Object.entries(testAnswers(queue, own, source)))
    data.set(path, answer);
  return input;
}

test('the queue run proves Test while the main run of the same commit is unfinished', async () => {
  const { gates: proven } = requirePinnedSource(await unfinishedMain());
  assert.deepEqual(proven['turbo-unit-tests.yaml'], {
    runId: QUEUE_RUN,
    attempt: 1,
  });
});

for (const [name, change] of Object.entries(REFUSED)) {
  test(`a pin is refused with ${name}`, async () => {
    const input = await unfinishedMain(change);
    assert.throws(() => requirePinnedSource(input), { code: 'PIN_GATE' });
  });
}

test('a pin accepts a main run that reused the queue run', async () => {
  const input = await unfinishedMain(undefined, reusedFixture);
  const { gates: proven } = requirePinnedSource(input);
  assert.equal(proven['turbo-unit-tests.yaml'].runId, QUEUE_RUN);
});

for (const [name, change] of Object.entries(REUSE_REFUSED)) {
  test(`a pin is refused after reuse with ${name}`, async () => {
    const input = await unfinishedMain(change, reusedFixture);
    assert.throws(() => requirePinnedSource(input), { code: 'PIN_GATE' });
  });
}
