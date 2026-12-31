import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  main as findReusable,
  queueTest,
  testEvidence,
  testEvidenceAsync,
} from './queue-test-proof.mjs';
import workflows from './workflow-yaml-test-helper.js';
import {
  mainFixture,
  QUEUE_RUN,
  queueFixture,
  REFUSED,
  REUSE_REFUSED,
  reusedFixture,
  testAnswers,
} from './queue-test-proof-fixture.mjs';

const sha = 'a'.repeat(40);
const reader = (answers) => (path) => {
  assert.ok(Object.hasOwn(answers, path), `Unexpected read ${path}`);
  return structuredClone(answers[path]);
};
const read = (queue, main = mainFixture(sha)) =>
  reader(testAnswers(queue, main, sha));

test('a passed queue run of the same commit is proof', () => {
  const queue = queueFixture(sha);
  const proof = queueTest(sha, read(queue));
  assert.equal(proof.run.id, QUEUE_RUN);
  assert.deepEqual(proof.payload.jobs, queue.jobs);
});

test('the required names match the jobs and steps of the Test workflow', () => {
  const { jobs } = workflows.readWorkflow('turbo-unit-tests.yaml');
  const machines = Number(
    jobs.changes.steps.find(({ id }) => id === 'machines').env.MACHINES
  );
  const units = Array.from({ length: machines }, (_, index) => index);
  const roots = jobs['root-script-shards'].strategy.matrix.shard;
  const [verdict] = jobs['queue-verdict'].strategy.matrix.test;
  // GitHub adds the matrix value to a name that does not contain it.
  const named = (id, suffix = '') => ({
    name: jobs[id].name.replace('${{ matrix.test }}', verdict) + suffix,
    steps: jobs[id].steps
      .filter((step) => step.name)
      .map(({ name }) => ({
        name,
        status: 'completed',
        conclusion: 'success',
      })),
    status: 'completed',
    conclusion: 'success',
    run_id: QUEUE_RUN,
    run_attempt: 1,
    head_sha: sha,
  });
  const shards = [
    ...units.map((index) => named('test-shards-pr', ` (${index})`)),
    ...roots.map((index) => named('root-script-shards', ` (${index})`)),
  ];
  const summaries = [
    'queue-verdict',
    'build',
    'root-script-tests',
    'coverage-result',
  ].map((id) => named(id));
  const queue = queueFixture(sha);
  queue.jobs = [...summaries, ...shards];
  assert.equal(queueTest(sha, read(queue))?.run.id, QUEUE_RUN);
  // Every job counts, so an added shard must be required as well.
  for (const missing of queue.jobs) {
    const jobsLeft = queue.jobs.filter((job) => job !== missing);
    assert.equal(
      queueTest(sha, read({ ...queue, jobs: jobsLeft })),
      undefined,
      missing.name
    );
  }
});

const drop = (queue, name) =>
  queue.jobs.splice(queue.jobs.indexOf(queue.find(name)), 1);
const incomplete = {
  'another commit': ({ run }) => (run.head_sha = 'c'.repeat(40)),
  'a complete run of another commit': ({ run, jobs }) => {
    for (const item of [run, ...jobs]) item.head_sha = 'c'.repeat(40);
  },
  'a pull request run': ({ run }) => (run.event = 'pull_request'),
  'a push run': ({ run }) => (run.event = 'push'),
  'another workflow': ({ run }) => (run.workflow_id = 1),
  'another workflow file': ({ run }) =>
    (run.path = '.github/workflows/type-check.yaml'),
  'another branch': ({ run }) => (run.head_branch = 'main'),
  'a queue for another branch': ({ run }) =>
    (run.head_branch = run.head_branch.replace('/main/', '/production/')),
  'another repository': ({ run }) =>
    (run.repository = { id: 1, full_name: 'tutur3u/platform' }),
  'a fork': ({ run }) =>
    (run.head_repository = { id: 1, full_name: 'someone/platform' }),
  'a repeated run': ({ run }) => (run.run_attempt = 2),
  'an unfinished run': ({ run }) => (run.status = 'in_progress'),
  'a failed run': ({ run }) => (run.conclusion = 'failure'),
  'a cancelled run': ({ run }) => (run.conclusion = 'cancelled'),
  'a skipped run': ({ run }) => (run.conclusion = 'skipped'),
  'a failed unit shard': (queue) =>
    (queue.find('Unit test shard (2)').conclusion = 'failure'),
  'a skipped unit shard': (queue) =>
    (queue.find('Unit test shard (2)').conclusion = 'skipped'),
  'a missing unit shard': (queue) => drop(queue, 'Unit test shard (3)'),
  'a unit shard without its test step': (queue) =>
    (queue.find('Unit test shard (0)').steps = []),
  'a failed root shard': (queue) =>
    (queue.find('Root script shard (1)').conclusion = 'failure'),
  'a root shard that skipped its tests': (queue) =>
    (queue.find('Root script shard (1)').steps[0].conclusion = 'skipped'),
  'a missing root shard': (queue) => drop(queue, 'Root script shard (0)'),
  'a documentation-only run without unit tests': (queue) =>
    (queue.find('Unit Tests (24)').steps[1].conclusion = 'skipped'),
  'skipped root tests': (queue) =>
    (queue.find('Root script tests (24)').conclusion = 'skipped'),
  'a missing verdict': (queue) => drop(queue, 'Queue verdict: Test'),
  'a second verdict': (queue) =>
    queue.jobs.push(queue.find('Queue verdict: Test')),
  'a job of another run': ({ jobs }) => (jobs[0].run_id = 1),
  'a job of another attempt': ({ jobs }) => (jobs[0].run_attempt = 2),
  'a job of another commit': ({ jobs }) => (jobs[0].head_sha = 'c'.repeat(40)),
};
for (const [name, change] of Object.entries(incomplete)) {
  test(`no proof: ${name}`, () => {
    const queue = queueFixture(sha);
    change(queue);
    assert.equal(queueTest(sha, read(queue)), undefined);
  });
}

test('no proof: no queue run, several runs, a partial list or a late repeat', () => {
  const { run } = queueFixture(sha);
  const listing = `actions/workflows/turbo-unit-tests.yaml/runs?event=merge_group&head_sha=${sha}&per_page=2`;
  const changes = [
    [listing, { total_count: 0, workflow_runs: [] }],
    [listing, { total_count: 2, workflow_runs: [run, run] }],
    [listing, { total_count: 2, workflow_runs: [run] }],
    [
      `actions/runs/${QUEUE_RUN}/attempts/1/jobs?per_page=100`,
      { total_count: 101 },
    ],
    [`actions/runs/${QUEUE_RUN}`, { run_attempt: 2, status: 'in_progress' }],
  ];
  for (const [path, change] of changes) {
    const answers = testAnswers(queueFixture(sha), mainFixture(sha), sha);
    answers[path] = { ...answers[path], ...change };
    assert.equal(queueTest(sha, reader(answers)), undefined, path);
  }
  assert.equal(
    queueTest('main', () => assert.fail('No read')),
    undefined
  );
});

const judge = (queue, main, answer = read(queue, main)) =>
  testEvidence(
    main.run,
    { total_count: main.jobs.length, jobs: main.jobs },
    answer
  );

test('the queue run stands in for an unfinished first main run', () => {
  for (const status of ['queued', 'in_progress', 'pending']) {
    const main = mainFixture(sha);
    main.run.status = status;
    if (status !== 'in_progress') main.jobs = [];
    assert.equal(judge(queueFixture(sha), main).run.id, QUEUE_RUN);
  }
});

for (const [name, change] of Object.entries(REFUSED)) {
  test(`main's own run counts with ${name}`, () => {
    const queue = queueFixture(sha);
    const main = mainFixture(sha);
    change(queue, main);
    assert.equal(judge(queue, main).run, main.run);
  });
}

test('other runs never lead to a read of the queue', () => {
  for (const change of [
    { path: '.github/workflows/type-check.yaml' },
    { event: 'workflow_dispatch' },
    { head_branch: 'production' },
    { status: 'completed', conclusion: 'success' },
  ]) {
    const main = mainFixture(sha);
    Object.assign(main.run, change);
    const none = () => assert.fail('No read');
    assert.equal(judge(queueFixture(sha), main, none).run, main.run);
  }
});

test('a failed read of the queue is an error, not an answer', () => {
  assert.throws(
    () =>
      judge(queueFixture(sha), mainFixture(sha), () => {
        throw new Error('GitHub answered 500');
      }),
    /answered 500/
  );
});

test('the queue run stands in for a main run that reused it', async () => {
  const queue = queueFixture(sha);
  const main = reusedFixture(sha);
  assert.equal(judge(queue, main).run.id, QUEUE_RUN);
  const payload = { total_count: main.jobs.length, jobs: main.jobs };
  const answer = read(queue, main);
  const later = await testEvidenceAsync(main.run, payload, async (path) =>
    answer(path)
  );
  assert.deepEqual(later, judge(queue, main));
});

for (const [name, change] of Object.entries(REUSE_REFUSED)) {
  test(`a reused result does not count with ${name}`, () => {
    const queue = queueFixture(sha);
    const main = reusedFixture(sha);
    change(queue, main);
    assert.equal(judge(queue, main).run, main.run);
  });
}

async function reusable({ change = () => {}, env = {}, answer, ...timing }) {
  const dir = mkdtempSync(join(tmpdir(), 'queue-test-proof-'));
  const output = join(dir, 'output');
  const queue = queueFixture(sha);
  change(queue);
  let reads = 0;
  try {
    await findReusable(
      {
        GITHUB_REPOSITORY: 'tutur3u/platform',
        GITHUB_EVENT_NAME: 'push',
        GITHUB_REF: 'refs/heads/main',
        GITHUB_RUN_ATTEMPT: '1',
        GITHUB_SHA: sha,
        GITHUB_OUTPUT: output,
        GH_TOKEN: 'token',
        ...env,
      },
      {
        fetch: async (url) => {
          reads += 1;
          const path = url.replace(
            'https://api.github.com/repos/tutur3u/platform/',
            ''
          );
          return { ok: true, json: async () => read(queue)(path), ...answer };
        },
        pause: () => assert.fail('A lost proof must not wait'),
        ...timing,
      }
    );
    return { reads, output: readFileSync(output, 'utf8') };
  } finally {
    rmSync(dir, { recursive: true });
  }
}

test('main reuses only a complete proof with its coverage', async () => {
  assert.equal((await reusable({})).output, `run_id=${QUEUE_RUN}\n`);
  for (const change of [
    ...Object.entries(incomplete)
      .filter(([name]) => name !== 'an unfinished run')
      .map(([, item]) => item),
    ({ artifacts }) => (artifacts[1].expired = true),
    ({ artifacts }) => artifacts.pop(),
    ({ artifacts }) => artifacts.push(artifacts[0]),
  ])
    assert.equal((await reusable({ change })).output, 'run_id=\n');
});

test('main runs every test after an API error or outside a first push', async () => {
  for (const answer of [
    { ok: false, status: 500 },
    { ok: false, status: 403 },
    { json: async () => null },
    { json: async () => JSON.parse('{') },
  ])
    assert.equal((await reusable({ answer })).output, 'run_id=\n');
  for (const env of [
    { GITHUB_RUN_ATTEMPT: '2' },
    { GITHUB_EVENT_NAME: 'workflow_dispatch' },
    { GITHUB_REF: 'refs/heads/production' },
    { GITHUB_REPOSITORY: 'someone/platform' },
  ])
    assert.deepEqual(await reusable({ env }), {
      reads: 0,
      output: 'run_id=\n',
    });
});

test('main waits a limited time for the end of the queue run', async () => {
  for (const [rounds, output] of [
    [2, `run_id=${QUEUE_RUN}\n`],
    [99, 'run_id=\n'],
  ]) {
    let time = 0;
    let run;
    const result = await reusable({
      change: (queue) => {
        run = queue.run;
        Object.assign(run, { status: 'in_progress', conclusion: null });
      },
      now: () => time,
      pause: async (ms) => {
        time += ms;
        if (time === rounds * ms)
          Object.assign(run, { status: 'completed', conclusion: 'success' });
      },
      waitMs: 60_000,
      everyMs: 15_000,
    });
    assert.equal(result.output, output);
    assert.equal(time, Math.min(rounds * 15_000, 60_000));
  }
});
