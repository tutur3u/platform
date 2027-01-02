import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { close, watch } from './main-door.mjs';
import { client } from './merge-verdict-github.mjs';
import { sweep } from './merge-verdict.mjs';
import {
  activeDoor,
  evaluatePullRequest,
  evaluateQueueEntry,
  evaluateRuns,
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

test('drafts and pull requests without the label wait', () => {
  const pull = { draft: false, labels: ['ready-for-ci'] };
  assert.equal(evaluatePullRequest(pull, green(), full).state, 'SUCCESS');
  for (const change of [{ draft: true }, { labels: [] }])
    assert.equal(
      evaluatePullRequest({ ...pull, ...change }, green(), full).state,
      'PENDING'
    );
});

test('a queue entry needs its own runs, a pull request that is not red and an open door', () => {
  const runs = green('merge_group');
  const door = { until: '2027-01-03T06:40:00Z' };
  assert.equal(evaluateQueueEntry(runs, undefined, null).state, 'SUCCESS');
  assert.equal(
    evaluateQueueEntry(runs, { state: 'PENDING' }, null).state,
    'SUCCESS'
  );
  assert.equal(
    evaluateQueueEntry(runs, { state: 'FAILURE', description: 'x' }, null)
      .state,
    'FAILURE'
  );
  assert.deepEqual(evaluateQueueEntry(runs, undefined, door), {
    state: 'PENDING',
    description: 'Main is closed until 2027-01-03T06:40:00Z',
  });
  assert.equal(
    evaluateQueueEntry(
      [...runs, run('x.yaml', 'FAILURE', 1, { event: 'merge_group' })],
      undefined,
      door
    ).state,
    'FAILURE'
  );
  assert.equal(evaluateQueueEntry(green(), undefined, null).state, 'PENDING');
});

test('descriptions stay within the limit of a commit status', () => {
  const many = [...Array(40).keys()].map((id) =>
    run(`workflow-${id}.yaml`, 'FAILURE')
  );
  const { description } = evaluateRuns('pull_request', many, full);
  assert.equal([...description].length, 140);
});

const start = Date.parse('2027-01-03T06:00:00Z');
const marker = (minutes, extra = {}) => ({
  oid: 'd'.repeat(40),
  committedDate: new Date(start).toISOString(),
  message: JSON.stringify({
    until: new Date(start + minutes * 60_000).toISOString(),
  }),
  ...extra,
});

test('the door opens by the clock, and a bad marker never closes it', () => {
  assert.equal(activeDoor(null, start), null);
  assert.equal(activeDoor(marker(5), start + 60_000).oid, 'd'.repeat(40));
  assert.equal(activeDoor(marker(5), start + 5 * 60_000), null);
  assert.ok(activeDoor(marker(600), start + 44 * 60_000));
  assert.equal(activeDoor(marker(600), start + 45 * 60_000), null);
  for (const message of ['', 'x', 'null', '{}', '{"until":"later"}'])
    assert.equal(activeDoor(marker(5, { message }), start), null, message);
  assert.equal(activeDoor(marker(5), start - 60 * 60_000), null);
});

const sha = (letter) => letter.repeat(40);
function fakeGitHub(overrides = {}) {
  const posts = [];
  return {
    posts,
    overview: async () => ({
      remaining: 900,
      version: 'v',
      door: null,
      pulls: [
        { number: 1, draft: false, labels: ['ready-for-ci'], oid: sha('a') },
      ],
      entries: [{ number: 1, oid: sha('b') }],
      ...overrides,
    }),
    runs: async () =>
      new Map([
        [sha('a'), green()],
        [sha('b'), green('merge_group')],
      ]),
    suitesWithCheck: async () => new Set([1]),
    post: async (oid, _context, next) => posts.push([oid, next.state]),
  };
}
const quiet = { log: () => {} };

test('a sweep posts changes only, queue entries first', async () => {
  const github = fakeGitHub();
  await sweep(github, quiet);
  assert.deepEqual(github.posts, [
    [sha('b'), 'SUCCESS'],
    [sha('a'), 'SUCCESS'],
  ]);
  const current = {
    state: 'SUCCESS',
    description: 'Every check that applies has passed',
  };
  const settled = fakeGitHub({
    pulls: [
      {
        number: 1,
        draft: false,
        labels: ['ready-for-ci'],
        oid: sha('a'),
        current,
      },
    ],
    entries: [{ number: 1, oid: sha('b'), current }],
  });
  await sweep(settled, quiet);
  assert.deepEqual(settled.posts, []);
  const closed = fakeGitHub({
    door: marker(5),
    entries: [{ number: 1, oid: sha('b'), current }],
  });
  const result = await sweep(closed, { ...quiet, now: start + 1000 });
  assert.equal(result.door.oid, 'd'.repeat(40));
  assert.deepEqual(closed.posts[0], [sha('b'), 'PENDING']);
});

test('a sweep fails when a queue entry cannot be updated', async () => {
  const github = fakeGitHub();
  github.post = async () => {
    throw new Error('no');
  };
  await assert.rejects(sweep(github, quiet), /no/u);
});

test('reads every page of check suites and refuses a partial answer', async () => {
  const page = (conclusion, hasNextPage) => ({
    data: {
      repository: {
        c0: {
          checkSuites: {
            pageInfo: { hasNextPage, endCursor: 'next' },
            nodes: [
              {
                databaseId: 1,
                status: 'COMPLETED',
                conclusion,
                workflowRun: {
                  event: 'pull_request',
                  runNumber: 1,
                  workflow: { name: 'X', resourcePath: '/a/b/x.yaml' },
                },
              },
            ],
          },
        },
      },
    },
  });
  const github = (answers) =>
    client({
      token: 't',
      repository: 'tutur3u/platform',
      fetchImpl: async () => ({ ok: true, json: async () => answers.shift() }),
    });
  const found = await github([
    page('SUCCESS', true),
    page('FAILURE', false),
  ]).runs([sha('a')]);
  assert.deepEqual(
    found.get(sha('a')).map((item) => [item.file, item.conclusion]),
    [
      ['x.yaml', 'SUCCESS'],
      ['x.yaml', 'FAILURE'],
    ]
  );
  await assert.rejects(
    github([{ ...page('SUCCESS', false), errors: [{ message: 'late' }] }]).runs(
      [sha('a')]
    ),
    /late/u
  );
  await assert.rejects(github([]).runs(['main']), /full commit SHA/u);
});

// A small stand-in for GitHub's side of the door.
function doorWorld({ acknowledges = true } = {}) {
  const world = { now: start, marker: null, main: sha('1'), entries: [] };
  world.clock = () => world.now;
  world.wait = async (ms) => {
    world.now += ms;
    if (acknowledges && world.marker) world.marker.acknowledged = true;
    for (const entry of world.entries)
      entry.state = world.marker ? 'PENDING' : entry.state;
  };
  world.api = (args, input) => {
    if (args[0] === 'graphql')
      return {
        data: {
          repository: {
            main: { target: { oid: world.main } },
            door: world.marker && {
              target: {
                ...world.marker,
                status: world.marker.acknowledged
                  ? { context: { state: 'SUCCESS' } }
                  : null,
              },
            },
            mergeQueue: {
              entries: {
                nodes: world.entries.map(
                  ({ number, state: verdict, text }) => ({
                    pullRequest: { number },
                    headCommit: {
                      status: {
                        context: { state: verdict, description: text },
                      },
                    },
                  })
                ),
              },
            },
          },
        },
      };
    if (args[1] === 'DELETE') world.marker = null;
    else if (args[2]?.endsWith('/git/commits')) {
      world.created = {
        oid: sha('d'),
        message: input.message,
        committedDate: new Date(world.now).toISOString(),
      };
      return { sha: sha('d') };
    } else if (args[2]?.endsWith('/git/refs')) world.marker = world.created;
    else return { tree: { sha: sha('e') } };
    return null;
  };
  return { ...quiet, ...world, world };
}

test('closing prints main only once nothing can land', async () => {
  const tools = doorWorld();
  tools.world.entries.push({ number: 1, state: 'SUCCESS' });
  const result = await close({ minutes: '20', reason: 'release' }, tools);
  assert.equal(result.main, sha('1'));
  assert.ok(tools.world.now - start >= 90_000);
  await assert.rejects(
    close({ minutes: '20', reason: 'again' }, tools),
    /already closed/u
  );
});

test('closing names no commit when GitHub does not confirm it', async () => {
  await assert.rejects(
    close({ minutes: '20', reason: 'x' }, doorWorld({ acknowledges: false })),
    /Not confirmed/u
  );
  for (const minutes of ['0', '46', 'x', undefined])
    await assert.rejects(close({ minutes, reason: 'x' }, doorWorld()));
  await assert.rejects(close({ minutes: '5' }, doorWorld()), /reason/u);
});

test('watching fails when entries are still held after the end', async () => {
  const tools = doorWorld();
  await watch(tools);
  tools.world.entries.push({
    number: 1,
    state: 'PENDING',
    text: 'Main is closed until then',
  });
  await assert.rejects(watch(tools), /still held/u);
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
});
