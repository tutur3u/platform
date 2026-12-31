const assert = require('node:assert/strict');
const test = require('node:test');
const { client } = require('./unit-test-github');
const { machinesNeeded, otherTurn, recordEvery } = require('./unit-test-turn');

const now = Date.parse('2026-01-02T15:00:00Z');

test('one of four runs on main records', async () => {
  assert.equal(recordEvery, 4);
  const ids = [10, 11, 12, 20, 30, 31, 32, 40, 41];
  let since;
  const github = {
    mainRuns: async (time) => {
      since = time;
      return ids.map((id) => ({ id }));
    },
  };
  const recording = [];
  for (const run of ids)
    if (!(await otherTurn({ github, run, now }))) recording.push(run);
  assert.deepEqual(recording, [10, 30, 41]);
  assert.equal(new Date(since).toISOString(), '2026-01-02T12:00:00.000Z');
  assert.match(
    await otherTurn({ github, run: 12, now }),
    /on purpose: run 3 of 4/
  );
  await assert.rejects(otherTurn({ github, run: 99, now }), /cannot count/);
  const many = {
    mainRuns: async () => Array.from({ length: 100 }, (_, id) => ({ id })),
  };
  await assert.rejects(otherTurn({ github: many, run: 8, now }), /cannot/);
});

const queued = { status: 'queued', labels: ['ubuntu-latest'] };
const running = { ...queued, status: 'in_progress' };
const landing = { id: 1, event: 'merge_group', head_branch: 'gh-readonly' };

test('nothing records while a release or landing waits', async () => {
  // Each entry of `seen` holds the jobs of one look.
  const ask = async (runs, ...seen) => {
    let look = 0;
    const answer = await machinesNeeded({
      github: {
        openRuns: async () => runs,
        jobs: async () => seen[Math.min(look, seen.length - 1)],
      },
      pause: async () => look++,
    });
    return answer ?? 'free';
  };
  assert.equal(await ask([], []), 'free');
  assert.equal(await ask([landing], [running]), 'free');
  assert.match(await ask([landing], [running, queued]), /on purpose.*waits/);
  // A job that was only starting has its machine at the next look.
  assert.equal(await ask([landing], [queued], [running]), 'free');
  assert.equal(await ask([landing], [{ ...queued, labels: ['mac'] }]), 'free');
  for (const [event, head_branch, counts] of [
    ['push', 'land/x', true],
    ['push', 'production', true],
    ['push', 'release-please--branches--main', true],
    ['workflow_dispatch', 'main', true],
    ['workflow_run', 'main', true],
    ['schedule', 'main', true],
    ['push', 'main', false],
    ['push', 'feat/x', false],
    ['pull_request', 'feat/x', false],
  ])
    assert.equal(
      (await ask([{ id: 1, event, head_branch }], [queued])) !== 'free',
      counts,
      event + ' ' + head_branch
    );
  const many = Array.from({ length: 26 }, () => landing);
  assert.match(await ask(many, [running]), /cannot tell/);
  const down = { openRuns: async () => Promise.reject(new Error('503\n')) };
  assert.match(await machinesNeeded({ github: down }), /cannot tell.*503 $/);
});

test('a list that was cut off is not an answer', async () => {
  const reply = (body) =>
    client('token', async () => new Response(JSON.stringify(body)));
  const runs = { workflow_runs: [landing], total_count: 1 };
  assert.equal((await reply(runs).openRuns()).length, 2);
  await assert.rejects(
    reply({ ...runs, total_count: 2 }).openRuns(),
    /Not all/
  );
  await assert.rejects(reply({ ...runs, total_count: undefined }).openRuns());
  const jobs = { jobs: [queued], total_count: 1 };
  assert.deepEqual(await reply(jobs).jobs(1), [queued]);
  await assert.rejects(reply({ ...jobs, total_count: 101 }).jobs(1), /Not all/);
});
