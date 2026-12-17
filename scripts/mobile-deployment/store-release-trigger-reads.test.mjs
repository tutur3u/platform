import assert from 'node:assert/strict';
import test from 'node:test';
import {
  finishedJobs,
  readable,
  retryAsyncRead,
  retryRead,
  withFinishedGate,
  withTimeLimit,
} from './store-release-trigger.mjs';

const tip = 'a'.repeat(40);
const older = 'b'.repeat(40);

// A GitHub listing that is complete by its own total.
const listing = (name, list) => ({ total_count: list.length, [name]: list });

test('an answer missing anything the trigger reads is unreadable, not a refusal', () => {
  const runs = 'x/runs?head_sha=1';
  const jobs = 'x/runs/1/jobs?filter=latest';
  const main = 'x/git/ref/heads/main';
  const artifacts = 'x/runs/1/artifacts?per_page=100';
  const artifact = { id: 1, name: 'tree', expired: false };
  const push = {
    id: 1,
    run_number: 2,
    run_attempt: 1,
    status: 'completed',
    conclusion: 'success',
    event: 'push',
    head_sha: tip,
    head_branch: 'main',
    display_title: 'Test',
    repository: { full_name: 'tutur3u/platform' },
    head_repository: { full_name: 'tutur3u/platform' },
  };
  const step = { name: 'Run', status: 'completed', conclusion: 'success' };
  const job = { ...step, steps: [step] };
  const unreadable = (route, data) =>
    assert.throws(
      () => readable(route, data),
      (error) => error.code !== 'ERR_ASSERTION' && /read/u.test(error.message),
      JSON.stringify([route, data])
    );
  for (const field of Object.keys(push))
    for (const value of [undefined, null, '', 0, -1, 'other', [tip]]) {
      const free = ['event', 'head_branch', 'display_title'].includes(field);
      if (free && value === 'other') continue;
      unreadable(
        runs,
        listing('workflow_runs', [push, { ...push, [field]: value }])
      );
    }
  for (const field of Object.keys(job))
    for (const value of [undefined, null, ''])
      unreadable(jobs, listing('jobs', [job, { ...job, [field]: value }]));
  for (const [route, data] of [
    [runs, null],
    [runs, {}],
    [runs, listing('workflow_runs', [null])],
    [jobs, {}],
    [jobs, listing('jobs', [{ ...job, steps: [{ ...step, name: '' }] }])],
    [jobs, listing('jobs', [{ ...job, steps: [] }])],
    [artifacts, {}],
    [artifacts, listing('artifacts', [{ ...artifact, id: 0 }])],
    [artifacts, listing('artifacts', [{ ...artifact, name: undefined }])],
    [artifacts, listing('artifacts', [{ ...artifact, expired: undefined }])],
    [main, { ref: 'refs/heads/main', object: {} }],
    [main, { ref: 'refs/heads/main', object: { sha: [tip] } }],
    [main, { ref: 'refs/heads/other', object: { sha: tip } }],
  ])
    unreadable(route, data);
  const open = { status: 'in_progress', conclusion: null };
  for (const [route, data] of [
    [runs, listing('workflow_runs', [])],
    [runs, listing('workflow_runs', [push, { ...push, ...open }])],
    // A pull request from a deleted fork has no head repository.
    [
      runs,
      listing('workflow_runs', [
        { ...push, event: 'pull_request', head_repository: null },
      ]),
    ],
    [
      jobs,
      listing('jobs', [
        job,
        { ...job, ...open, steps: [{ ...step, ...open }] },
      ]),
    ],
    [
      jobs,
      listing('jobs', [{ ...job, conclusion: 'skipped', steps: undefined }]),
    ],
    [main, { ref: 'refs/heads/main', object: { sha: tip } }],
    [artifacts, listing('artifacts', [artifact])],
  ])
    assert.equal(readable(route, data), data);
});

test('a listing that lags behind the finished gate is unreadable, not a refusal', () => {
  const gate = {
    id: 7,
    run_attempt: 2,
    head_sha: tip,
    path: '.github/workflows/oxc-check.yaml',
  };
  const route = (file, sha = tip) =>
    `repos/x/actions/workflows/${file}/runs?head_sha=${sha}&per_page=100`;
  const own = route('oxc-check.yaml');
  const listed = (...workflow_runs) => ({ workflow_runs });
  const success = { id: 7, run_attempt: 2, conclusion: 'success' };
  for (const data of [
    listed(),
    listed({ ...success, id: 8 }),
    listed({ ...success, run_attempt: 1 }),
    listed({ ...success, conclusion: null }),
  ])
    assert.throws(
      () => withFinishedGate(own, data, gate),
      (error) => error.code !== 'ERR_ASSERTION' && /yet/u.test(error.message)
    );
  for (const [read, data] of [
    [own, listed(success)],
    // A later attempt is running; its own completion decides.
    [own, listed({ ...success, run_attempt: 3, conclusion: null })],
    [route('type-check.yaml'), listed()],
    [route('oxc-check.yaml', older), listed()],
  ])
    assert.equal(withFinishedGate(read, data, gate), data);
});

test('reads are repeated a bounded number of times', async () => {
  const flaky = (failures) => {
    let calls = 0;
    return () => {
      calls += 1;
      if (calls <= failures) throw new Error(`failure ${calls}`);
      return calls;
    };
  };
  const waits = [];
  const wait = (ms) => {
    waits.push(ms);
  };
  assert.equal(retryRead(flaky(3), { wait })(), 4);
  assert.deepEqual(waits, [2_000, 4_000, 8_000]);
  assert.throws(() => retryRead(flaky(9), { wait })(), /failure 4/u);
  const asyncFlaky = (failures) => {
    const read = flaky(failures);
    return async () => read();
  };
  assert.equal(await retryAsyncRead(asyncFlaky(3), { wait })(), 4);
  await assert.rejects(retryAsyncRead(asyncFlaky(9), { wait })(), /failure 4/u);
});

test('a listing shorter than its own total is unreadable', () => {
  const artifact = { id: 1, name: 'tree', expired: false };
  const read = (query, total_count, length) =>
    readable(`x/runs/1/artifacts${query}`, {
      total_count,
      artifacts: Array(length).fill(artifact),
    });
  for (const [query, total, length] of [
    ['?per_page=100', 10, 9],
    ['?per_page=100', 101, 99],
    ['?per_page=100&page=2', 103, 2],
    ['?per_page=40', 41, 39],
    ['?page=1', 31, 29],
    ['?per_page=100', undefined, 1],
    ['?per_page=100', null, 0],
  ])
    assert.throws(
      () => read(query, total, length),
      /without readable artifacts/u,
      query + total
    );
  for (const [query, total, length] of [
    ['?per_page=100', 10, 10],
    ['?per_page=100', 250, 100],
    ['?per_page=100&page=3', 250, 50],
    ['?per_page=100&page=4', 250, 0],
    ['?page=1', 31, 30],
  ])
    assert.equal(read(query, total, length).artifacts.length, length);
});

test('unfinished jobs in a finished run are unreadable', () => {
  const runs = 'repos/x/actions/workflows/test.yaml/runs?head_sha=1';
  const listed = (status, conclusion = null) =>
    listing('workflow_runs', [{ id: 7, status, conclusion }]);
  const late = listing('jobs', [
    { status: 'completed' },
    { status: 'in_progress' },
  ]);
  const done = listing('jobs', [{ status: 'completed' }]);
  for (const route of [
    'repos/x/actions/runs/7/jobs?filter=latest',
    '/repos/x/actions/runs/7/jobs?filter=all&page=1',
    'repos/x/actions/runs/7/attempts/1/jobs?per_page=100',
  ]) {
    const check = finishedJobs();
    assert.equal(check(route, late), late);
    check(runs, listed('in_progress'));
    assert.equal(check(route, late), late);
    check(runs, listed('completed', 'success'));
    assert.throws(() => check(route, late), /unfinished jobs/u);
    assert.equal(check(route, done), done);
    assert.equal(check(route.replace('/7/', '/8/'), late), late);
    // A successful run had jobs; a cancelled one may have had none.
    const none = listing('jobs', []);
    assert.throws(() => check(route, none), /no jobs/u);
    const past = { total_count: 100, jobs: [] };
    assert.equal(check(route, past), past);
    check(runs, listed('completed', 'cancelled'));
    assert.equal(check(route, none), none);
    assert.throws(() => check(route, late), /unfinished jobs/u);
    // A rerun opens the run again.
    check(runs, listed('queued'));
    assert.equal(check(route, late), late);
  }
});

test('waiting and retrying end in an error at one time limit', async () => {
  assert.equal(await withTimeLimit(async () => 1), 1);
  // The timer ends a wait that never returns.
  await assert.rejects(
    withTimeLimit(() => new Promise(() => {}), { limit: 5 }),
    /time limit/u
  );
  // A request that blocks the timer past the limit ends in an error as well.
  let clock = 0;
  await assert.rejects(
    withTimeLimit(
      async () => {
        clock = 20;
      },
      { limit: 10, now: () => clock }
    ),
    /time limit/u
  );
  // The check ends retries that block the timer, and is not itself retried.
  for (const retry of [retryRead, retryAsyncRead]) {
    let time = 0;
    let reads = 0;
    await assert.rejects(
      withTimeLimit(
        async (check) =>
          retry(
            () => {
              reads += 1;
              throw new Error('gh: HTTP 502');
            },
            {
              check,
              wait: (ms) => {
                time += ms;
              },
            }
          )(),
        { limit: 6_000, now: () => time }
      ),
      /time limit/u
    );
    assert.equal(reads, 2);
  }
});
