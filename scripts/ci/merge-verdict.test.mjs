import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { client, sharesCommit } from './merge-verdict-github.mjs';
import { createMemory, health, OWN_FILES, sweep } from './merge-verdict.mjs';
import {
  evaluatePullRequest,
  evaluateQueueEntry,
  evaluateRuns,
  evaluateSecurityReview,
  pullsByCommit,
  REQUIRED,
} from './merge-verdict-rules.mjs';

const { readAllWorkflows } = createRequire(import.meta.url)(
  './workflow-yaml-test-helper'
);

const run = (file, conclusion, number = 1, extra = {}) => ({
  file,
  name: file,
  event: 'pull_request',
  number,
  suite: number,
  branch: 'topic',
  createdAt: '2027-01-03T06:00:00Z',
  status: conclusion ? 'COMPLETED' : 'IN_PROGRESS',
  conclusion,
  ...extra,
});
const full = new Map([...Array(9).keys()].map((id) => [id, true]));
const green = (event = 'pull_request') =>
  REQUIRED[event].map((file) => run(file, 'SUCCESS', 1, { event }));
const state = (runs, known = full) =>
  evaluateRuns('pull_request', runs, known).state;

test('is green only when every required workflow really passed', () => {
  assert.equal(state(green()), 'SUCCESS');
  for (const file of REQUIRED.pull_request) {
    const others = green().filter((item) => item.file !== file);
    assert.equal(state(others), 'PENDING', `${file} absent`);
    for (const conclusion of ['SKIPPED', 'CANCELLED', 'ACTION_REQUIRED', null])
      assert.equal(
        state([...others, run(file, conclusion)]),
        'PENDING',
        `${file} ${conclusion}`
      );
    for (const conclusion of [
      'FAILURE',
      'TIMED_OUT',
      'STARTUP_FAILURE',
      'STALE',
      'SOMETHING_NEW',
    ])
      assert.equal(
        state([...others, run(file, conclusion)]),
        'FAILURE',
        `${file} ${conclusion}`
      );
  }
});

test('a workflow that does not apply may be skipped, but never red', () => {
  assert.equal(state([...green(), run('x.yaml', 'SKIPPED')]), 'SUCCESS');
  assert.equal(state([...green(), run('x.yaml', 'FAILURE')]), 'FAILURE');
  assert.equal(state([...green(), run('x.yaml', null)]), 'PENDING');
});

test('a skipped or cancelled run never hides an older red one', () => {
  for (const conclusion of ['SKIPPED', 'CANCELLED'])
    assert.notEqual(
      state([
        ...green(),
        run('x.yaml', 'FAILURE', 1),
        run('x.yaml', conclusion, 2),
      ]),
      'SUCCESS',
      conclusion
    );
  assert.equal(
    state([
      ...green(),
      run('x.yaml', 'FAILURE', 1),
      run('x.yaml', 'SUCCESS', 2),
    ]),
    'SUCCESS'
  );
  assert.equal(
    state([...green(), run('x.yaml', 'SUCCESS', 1), run('x.yaml', null, 2)]),
    'PENDING'
  );
});

test('a run that a newer one replaced does not wait forever', () => {
  assert.equal(
    state([
      ...green(),
      run('x.yaml', 'CANCELLED', 1),
      run('x.yaml', 'SKIPPED', 2),
    ]),
    'SUCCESS'
  );
});

test('a run that was never admitted waits until a newer one replaces it', () => {
  const unadmitted = run('x.yaml', 'ACTION_REQUIRED', 1);
  assert.equal(state([...green(), unadmitted]), 'PENDING');
  assert.equal(
    state([...green(), unadmitted, run('x.yaml', 'SUCCESS', 2)]),
    'SUCCESS'
  );
});

test('a fork waits for any other fork with its commit, our own branch never does', () => {
  const shares = (own, other) =>
    sharesCommit(
      { number: 1, headRefOid: 'a', isCrossRepository: false, ...own },
      {
        associatedPullRequests: {
          nodes: [
            { number: 1, headRefOid: 'a', isCrossRepository: false, ...own },
            {
              number: 2,
              headRefOid: 'a',
              isCrossRepository: false,
              state: 'OPEN',
              baseRefName: 'main',
              ...other,
            },
          ],
        },
      }
    );
  const fork = { isCrossRepository: true };
  const closed = { state: 'CLOSED' };
  for (const change of [{}, closed, { baseRefName: 'production' }]) {
    assert.equal(shares(fork, { ...fork, ...change }), true);
    assert.equal(shares({}, { ...fork, ...change }), false);
    assert.equal(shares(fork, change), false);
  }
  assert.equal(shares(fork, { ...fork, headRefOid: 'b' }), false);
  assert.equal(shares({}, {}), true);
  assert.equal(shares({}, closed), false);
  assert.equal(shares({}, { ...closed, baseRefName: 'production' }), true);
});

test('a label-only run of Cheap PR Checks proves nothing', () => {
  const others = green().filter((item) => item.file !== 'pr-checks.yaml');
  const known = new Map([
    [1, true],
    [2, false],
  ]);
  assert.equal(
    state(
      [
        ...others,
        run('pr-checks.yaml', 'FAILURE', 1),
        run('pr-checks.yaml', 'SUCCESS', 2),
      ],
      known
    ),
    'FAILURE'
  );
  assert.equal(
    state([...others, run('pr-checks.yaml', 'SUCCESS', 2)], known),
    'PENDING'
  );
});

test('runs of another event do not count', () => {
  const pushes = green().map((item) => ({ ...item, event: 'push' }));
  assert.equal(state(pushes), 'PENDING');
  assert.equal(
    state([...green(), run('x.yaml', 'FAILURE', 1, { event: 'push' })]),
    'SUCCESS'
  );
});

test('a cancelled Cheap PR Checks run is not replaced by an older one', () => {
  const runs = [...green(), run('pr-checks.yaml', 'CANCELLED', 2)];
  assert.equal(state(runs, new Map([[1, true]])), 'PENDING');
});

const pull = {
  number: 1,
  draft: false,
  fork: false,
  branch: 'topic',
  author: 'vhpx',
  labels: ['ready-for-ci'],
  baseChangedAt: null,
  shared: false,
};

test('only runs of the own branch and the current base count', () => {
  const evaluate = (change, runs = green()) =>
    evaluatePullRequest({ ...pull, ...change }, runs, full).state;
  assert.equal(evaluate({}), 'SUCCESS');
  const runAt = Date.parse('2027-01-03T06:00:00Z');
  assert.equal(evaluate({ baseChangedAt: runAt }), 'SUCCESS');
  assert.equal(evaluate({ baseChangedAt: runAt + 1 }), 'PENDING');
  assert.equal(evaluate({ branch: 'other' }), 'PENDING');
  const forked = { branch: null };
  assert.equal(
    evaluate({}, [...green(), run('x.yaml', 'FAILURE', 1, forked)]),
    'SUCCESS'
  );
  assert.equal(evaluate({ fork: true }), 'PENDING');
  assert.equal(
    evaluate(
      { fork: true },
      green().map((item) => ({ ...item, ...forked }))
    ),
    'SUCCESS'
  );
});

test('a commit shared by two pull requests waits, but a fork cannot cause it', () => {
  const at = (...pulls) =>
    pullsByCommit(
      pulls.map((change) => ({ ...pull, oid: 'a', ...change }))
    ).get('a');
  const fork = { number: 2, fork: true, labels: [] };
  for (const pulls of [
    [{}, fork],
    [fork, {}],
  ]) {
    assert.equal(at(...pulls).number, 1);
    assert.equal(at(...pulls).shared, false);
  }
  for (const pulls of [
    [{}, { number: 2 }],
    [fork, { ...fork, number: 3 }],
    [{ shared: true }],
  ])
    assert.equal(at(...pulls).shared, true);
  assert.equal(
    evaluatePullRequest({ ...pull, shared: true }, green(), full).state,
    'PENDING'
  );
});

test('a Security review that applies must be green', () => {
  const judge = (check, sensitive = false) =>
    evaluateSecurityReview({ check, sensitive })?.state ?? 'passes';
  assert.equal(judge(null), 'passes');
  assert.equal(judge(null, true), 'PENDING');
  assert.equal(judge({ status: 'in_progress' }), 'PENDING');
  const ended = (conclusion) => judge({ status: 'completed', conclusion });
  assert.equal(ended('success'), 'passes');
  assert.equal(ended('neutral'), 'passes');
  assert.equal(ended('action_required'), 'PENDING');
  for (const conclusion of ['failure', 'cancelled', 'timed_out', null])
    assert.equal(ended(conclusion), 'FAILURE', String(conclusion));
});

test('drafts and pull requests without the label wait', () => {
  assert.equal(evaluatePullRequest(pull, green(), full).state, 'SUCCESS');
  for (const change of [{ draft: true }, { labels: [] }])
    assert.equal(
      evaluatePullRequest({ ...pull, ...change }, green(), full).state,
      'PENDING'
    );
});

test('a queue entry needs its own runs, a green pull request and an open door', () => {
  const runs = green('merge_group');
  const passed = { state: 'SUCCESS', description: 'x' };
  const door = { until: '2027-01-03T06:40:00Z', by: 'Releases', reason: 'web' };
  const judge = (...args) => evaluateQueueEntry(...args).state;
  assert.equal(judge(runs, passed, null), 'SUCCESS');
  assert.equal(judge(runs, undefined, null), 'PENDING');
  for (const state of ['PENDING', 'FAILURE'])
    assert.equal(judge(runs, { ...passed, state }, null), state);
  assert.deepEqual(evaluateQueueEntry(runs, passed, door), {
    state: 'PENDING',
    description: 'Main is closed until 2027-01-03T06:40:00Z by Releases: web',
  });
  const red = run('x.yaml', 'FAILURE', 1, { event: 'merge_group' });
  assert.equal(judge([...runs, red], passed, door), 'FAILURE');
  assert.equal(judge(green(), passed, null), 'PENDING');
});

test('descriptions stay within the limit of a commit status', () => {
  const many = [...Array(40).keys()].map((id) =>
    run(`workflow-${id}.yaml`, 'FAILURE')
  );
  const { description } = evaluateRuns('pull_request', many, full);
  assert.equal([...description].length, 140);
});

const now = Date.parse('2027-01-03T06:00:00Z');
const sha = (letter) => letter.repeat(40);
const passedStatus = {
  state: 'SUCCESS',
  description: 'Every check that applies has passed',
};
function fakeGitHub(overrides = {}) {
  const posts = [];
  const github = {
    posts,
    overview: async () => ({
      remaining: 900,
      blobs: [],
      doorMarkers: [],
      pulls: [{ ...pull, oid: sha('a'), current: null }],
      entries: [{ number: 1, oid: sha('b'), current: null }],
      ...overrides,
    }),
    runs: async () =>
      new Map([
        [sha('a'), green()],
        [sha('b'), green('merge_group')],
      ]),
    suitesWithCheck: async () => new Set([1]),
    securityReview: async () => ({ check: null, sensitive: false }),
    post: async (oid, _context, next) => posts.push([oid, next.state]),
  };
  return github;
}
const quiet = { log: () => {}, now };

test('green needs two sweeps in a row, and the queue waits for it', async () => {
  const github = fakeGitHub();
  const memory = createMemory();
  await sweep(github, { ...quiet, memory });
  assert.deepEqual(github.posts.splice(0), [
    [sha('b'), 'PENDING'],
    [sha('a'), 'PENDING'],
  ]);
  await sweep(github, { ...quiet, memory });
  assert.deepEqual(github.posts, [
    [sha('b'), 'SUCCESS'],
    [sha('a'), 'SUCCESS'],
  ]);
});

test('unchanged verdicts are not posted again, also after a restart', async () => {
  const github = fakeGitHub({
    pulls: [{ ...pull, oid: sha('a'), current: passedStatus }],
    entries: [{ number: 1, oid: sha('b'), current: passedStatus }],
  });
  await sweep(github, quiet);
  assert.deepEqual(github.posts, []);
});

test('a closed door withdraws a green queue entry', async () => {
  const github = fakeGitHub({
    doorMarkers: [
      {
        oid: sha('d'),
        committedDate: new Date(now - 1000).toISOString(),
        message: JSON.stringify({
          until: new Date(now + 60_000).toISOString(),
          by: 'Releases',
          reason: 'web release',
        }),
      },
    ],
    pulls: [{ ...pull, oid: sha('a'), current: passedStatus }],
    entries: [{ number: 1, oid: sha('b'), current: passedStatus }],
  });
  const { door } = await sweep(github, quiet);
  assert.equal(door.oid, sha('d'));
  assert.deepEqual(github.posts, [[sha('b'), 'PENDING']]);
});

test('a commit that cannot be read waits alone', async () => {
  const other = { ...pull, number: 2, oid: sha('c'), current: passedStatus };
  const github = fakeGitHub({
    pulls: [{ ...pull, oid: sha('a'), current: passedStatus }, other],
    entries: [],
  });
  github.runs = async () =>
    new Map([
      [sha('a'), green()],
      [sha('c'), null],
    ]);
  await sweep(github, quiet);
  assert.deepEqual(github.posts, [[sha('c'), 'PENDING']]);
  github.posts.length = 0;
  github.runs = async () =>
    new Map([
      [sha('a'), green()],
      [sha('c'), green()],
    ]);
  github.securityReview = async ({ number }) => {
    if (number === 2) throw new Error('no');
    return { check: null, sensitive: false };
  };
  await sweep(github, quiet);
  assert.deepEqual(github.posts, [[sha('c'), 'PENDING']]);
});

test('a missing or red Security review holds the pull request', async () => {
  for (const review of [
    { check: null, sensitive: true },
    { check: { status: 'completed', conclusion: 'failure' } },
  ]) {
    const github = fakeGitHub({
      pulls: [{ ...pull, oid: sha('a'), current: passedStatus }],
      entries: [],
    });
    github.securityReview = async () => review;
    await sweep(github, quiet);
    assert.notEqual(github.posts[0][1], 'SUCCESS');
  }
});

test('a sweep fails when an old green cannot be withdrawn', async () => {
  const pulls = [{ ...pull, draft: true, oid: sha('a') }];
  const refuse = async () => {
    throw new Error('no');
  };
  const github = fakeGitHub({ entries: [], pulls });
  github.post = refuse;
  await sweep(github, quiet);
  pulls[0].current = passedStatus;
  await assert.rejects(sweep(github, quiet), /no/u);
});

test('health fails when no run has looked lately or runs keep failing', async () => {
  const at = (minutes) => new Date(now - minutes * 60_000).toISOString();
  const check = (...runs) => health({ verdictRuns: async () => runs }, { now });
  const active = (minutes) => ({
    status: 'in_progress',
    run_started_at: at(minutes),
  });
  const ended = (conclusion, minutes) => ({
    conclusion,
    updated_at: at(minutes),
  });
  await check(active(1), ended('success', 1));
  await check(active(11), ended('failure', 11));
  await check(ended('success', 5), ended('failure', 6));
  for (const runs of [
    [],
    [ended('success', 11)],
    [ended('failure', 1)],
    [active(1), ended('failure', 1)],
    [{ status: 'queued' }, ended('cancelled', 1)],
  ])
    await assert.rejects(check(...runs), /merge verdict run/u);
});

const suitePage = (conclusion, hasNextPage) => ({
  checkSuites: {
    pageInfo: { hasNextPage, endCursor: 'next' },
    nodes: [
      {
        databaseId: 1,
        status: 'COMPLETED',
        conclusion,
        createdAt: '2027-01-03T06:00:00Z',
        branch: null,
        workflowRun: {
          event: 'pull_request',
          runNumber: 1,
          workflow: { name: 'X', resourcePath: '/a/b/x.yaml' },
        },
      },
    ],
  },
});
const reader = (answers) =>
  client({
    token: 't',
    repository: 'tutur3u/platform',
    fetchImpl: async () => ({ ok: true, json: async () => answers.shift() }),
  });
const answer = (...commits) => ({
  data: {
    repository: Object.fromEntries(
      commits.map((commit, index) => [`c${index}`, commit])
    ),
  },
});

test('reads every page of check suites', async () => {
  const found = await reader([
    answer(suitePage('SUCCESS', true)),
    answer(suitePage('FAILURE', false)),
  ]).runs([sha('a')]);
  assert.deepEqual(
    found
      .get(sha('a'))
      .map((item) => [item.file, item.conclusion, item.branch]),
    [
      ['x.yaml', 'SUCCESS', null],
      ['x.yaml', 'FAILURE', null],
    ]
  );
  await assert.rejects(reader([]).runs(['main']), /full commit SHA/u);
});

test('one unreadable commit does not spoil the others', async () => {
  const late = { errors: [{ message: 'late' }] };
  const good = answer(suitePage('SUCCESS', false));
  const found = await reader([late, good, late]).runs([sha('a'), sha('b')]);
  assert.equal(found.get(sha('a')).length, 1);
  assert.equal(found.get(sha('b')), null);
  await assert.rejects(reader([late, late]).runs([sha('a')]), /late/u);
  const endless = Array.from({ length: 12 }, () =>
    answer(suitePage('SUCCESS', true))
  );
  assert.equal((await reader(endless).runs([sha('a')])).get(sha('a')), null);
});

test('files decide whether a missing Security review is still to come', async () => {
  const review = (exempt, ...files) =>
    reader([{ check_runs: [] }, files.map((filename) => ({ filename }))])
      .securityReview({ oid: sha('a'), number: 1 }, 'Security review', exempt)
      .then(({ sensitive }) => sensitive);
  assert.equal(await review(false, 'README.md'), false);
  assert.equal(await review(false, '.github/workflows/x.yaml'), true);
  assert.equal(await review(true, '.github/workflows/x.yaml'), false);
});

const workflows = readAllWorkflows(undefined, { raw: true });

test('every required workflow exists and runs for its event', () => {
  for (const [event, files] of Object.entries(REQUIRED))
    for (const file of files) {
      const body = workflows[file]?.on?.[event];
      assert.ok(event in (workflows[file]?.on ?? {}), `${file} ${event}`);
      assert.equal(body?.paths ?? body?.['paths-ignore'], undefined, file);
    }
});

test('the workflow runs main only and can write nothing but statuses', () => {
  const workflow = workflows['merge-verdict.yaml'];
  assert.deepEqual(Object.keys(workflow.on).sort(), [
    'schedule',
    'workflow_dispatch',
  ]);
  assert.deepEqual(workflow.permissions, {});
  const job = workflow.jobs.verdict;
  assert.match(job.if, /github\.ref == 'refs\/heads\/main'$/u);
  assert.deepEqual(
    Object.entries(job.permissions).filter(([, level]) => level !== 'read'),
    [['statuses', 'write']]
  );
  assert.equal(job.steps[0].with.ref, 'refs/heads/main');
  assert.doesNotMatch(JSON.stringify(workflow), /secrets\./u);
  assert.deepEqual(
    job.steps[0].with['sparse-checkout'].trim().split('\n'),
    OWN_FILES
  );
});
