const ok = { status: 'completed', conclusion: 'success' };
const repository = { id: 536896722, full_name: 'tutur3u/platform' };
const SHARDS = [0, 1, 2, 3];
export const QUEUE_RUN = 900;
export const MAIN_RUN = 103;

const job = (name, ...steps) => ({
  name,
  ...ok,
  steps: steps.map((step) => ({ name: step, ...ok })),
});

/** A merge queue run that passed every test of `sha`. */
export function queueFixture(sha) {
  const run = {
    id: QUEUE_RUN,
    head_sha: sha,
    event: 'merge_group',
    workflow_id: 137637844,
    path: '.github/workflows/turbo-unit-tests.yaml',
    head_branch: `gh-readonly-queue/main/pr-7-${'b'.repeat(40)}`,
    repository,
    head_repository: repository,
    run_attempt: 1,
    ...ok,
  };
  const jobs = [
    job('Queue verdict: Test', 'Require the planned Test checks'),
    job(
      'Unit Tests (24)',
      'Require root script tests',
      'Require every unit-test shard'
    ),
    job(
      'Root script tests (24)',
      'Require all root script shards from one plan'
    ),
    job('Run tests and collect coverage', 'Require tests and coverage upload'),
    ...SHARDS.map((n) => job(`Unit test shard (${n})`, 'Test')),
    ...SHARDS.map((n) =>
      job(`Root script shard (${n})`, 'Run root script shard')
    ),
  ].map((entry) => ({
    ...entry,
    run_id: QUEUE_RUN,
    run_attempt: 1,
    head_sha: sha,
  }));
  const artifacts = SHARDS.map((n) => ({
    name: `coverage-shard-${n}`,
    expired: false,
  }));
  const find = (name) => jobs.find((item) => item.name === name);
  return { run, jobs, artifacts, find };
}

/** Main's own first Test run for `sha`, still working on its shards. */
export function mainFixture(sha) {
  const run = {
    ...queueFixture(sha).run,
    id: MAIN_RUN,
    run_number: 10,
    event: 'push',
    head_branch: 'main',
    status: 'in_progress',
    conclusion: null,
  };
  const own = { run_id: MAIN_RUN, run_attempt: 1, head_sha: sha };
  const jobs = [
    { ...job('Root script shard (0)', 'Run root script shard'), ...own },
    {
      ...own,
      name: 'Unit test shard (0)',
      status: 'in_progress',
      conclusion: null,
      steps: [],
    },
  ];
  return { run, jobs };
}

/** Main's own first Test run for `sha` after it reused the queue run. */
export function reusedFixture(sha) {
  const { run } = mainFixture(sha);
  const own = { run_id: MAIN_RUN, run_attempt: 1, head_sha: sha };
  const skipped = (name) => ({
    name,
    status: 'completed',
    conclusion: 'skipped',
    steps: [],
  });
  const jobs = [
    job(
      'Reuse the Test result of the merge queue',
      'Look for the queue run of this commit',
      'Record the proven queue run'
    ),
    ...[
      'Root script shard',
      'Root script tests (24)',
      'Unit test shard',
      'Unit test shard',
      'Run tests and collect coverage',
      'Unit Tests (24)',
    ].map(skipped),
  ].map((entry) => ({ ...entry, ...own }));
  return { run: { ...run, ...ok }, jobs };
}

/** GitHub's answers for both runs, by API path below the repository. */
export function testAnswers(queue, main, sha) {
  const file = 'actions/workflows/turbo-unit-tests.yaml/runs';
  const runs = { total_count: 1, workflow_runs: [main.run] };
  const jobs = (list) => ({ total_count: list.length, jobs: list });
  return {
    [`${file}?event=merge_group&head_sha=${sha}&per_page=2`]: {
      total_count: 1,
      workflow_runs: [queue.run],
    },
    [`actions/runs/${QUEUE_RUN}/attempts/1/jobs?per_page=100`]: jobs(
      queue.jobs
    ),
    [`actions/runs/${QUEUE_RUN}`]: queue.run,
    [`actions/runs/${MAIN_RUN}`]: main.run,
    [`actions/runs/${QUEUE_RUN}/artifacts?per_page=100`]: {
      total_count: queue.artifacts.length,
      artifacts: queue.artifacts,
    },
    [`${file}?event=push&branch=main&head_sha=${sha}&per_page=100`]: runs,
    [`${file}?head_sha=${sha}&per_page=100`]: runs,
    [`actions/runs/${MAIN_RUN}/attempts/${main.run.run_attempt}/jobs?per_page=100`]:
      jobs(main.jobs),
  };
}

/**
 * Changes after which a gate must refuse, although the queue run looks green
 * at first sight. Each receives the queue run and main's own run.
 */
export const REFUSED = {
  'a failed queue shard': (queue) =>
    (queue.find('Unit test shard (1)').conclusion = 'failure'),
  'a skipped queue shard': (queue) =>
    (queue.find('Unit test shard (1)').conclusion = 'skipped'),
  'a queue run of another commit': (queue) =>
    (queue.run.head_sha = 'c'.repeat(40)),
  'a failed queue run': (queue) => (queue.run.conclusion = 'failure'),
  'an unfinished queue run': (queue) =>
    Object.assign(queue.run, { status: 'in_progress', conclusion: null }),
  'a failed main run': (_, main) =>
    Object.assign(main.run, { status: 'completed', conclusion: 'failure' }),
  'a cancelled main run': (_, main) =>
    Object.assign(main.run, { status: 'completed', conclusion: 'cancelled' }),
  'a skipped main run': (_, main) =>
    Object.assign(main.run, { status: 'completed', conclusion: 'skipped' }),
  'a main run that passed without tests': (_, main) =>
    Object.assign(main.run, { status: 'completed', conclusion: 'success' }),
  'a failed shard in the unfinished main run': (_, main) =>
    (main.jobs[0].conclusion = 'failure'),
  'a repeated main run': (_, main) => {
    main.run.run_attempt = 2;
    for (const item of main.jobs) item.run_attempt = 2;
  },
};

/** Changes after which a gate must refuse a main run that reused the queue. */
export const REUSE_REFUSED = {
  ...Object.fromEntries(
    Object.entries(REFUSED).filter(([name]) => !name.includes('main run'))
  ),
  'a repeated queue run': (queue) => (queue.run.run_attempt = 2),
  'no record of the queue run': (_, main) =>
    (main.jobs[0].steps[1].conclusion = 'skipped'),
  'a failed record of the queue run': (_, main) =>
    (main.jobs[0].conclusion = 'failure'),
  'a repeated main run': REFUSED['a repeated main run'],
};
