import assert from 'node:assert/strict';
import test from 'node:test';
import { queueTest, testEvidence } from './queue-test-proof.mjs';
import workflows from './workflow-yaml-test-helper.js';
import {
  mainFixture,
  QUEUE_RUN,
  queueFixture,
  REFUSED,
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
  'a cancelled fifth shard': (queue) =>
    (queue.find('Unit test shard (4)').conclusion = 'cancelled'),
  'a missing sixth shard': (queue) => drop(queue, 'Unit test shard (5)'),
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
