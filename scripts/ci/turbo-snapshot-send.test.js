const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { evaluateExpression } = require('./github-expression-test-helper');
const { send } = require('./turbo-snapshot-send');
const { names } = require('./turbo-snapshot-watch');
const { event, fixture, runId } = require('./turbo-snapshot-writer-fixture');
const { readWorkflow } = require('./workflow-yaml-test-helper');

const main = { head_branch: 'main', head_repository_id: 1, repository_id: 1 };
const earlier = runId - 1;
const lists = [names.stop, names.good, 'runs'];
// Keep the relative order independent of how long fixture construction takes.
const baseTime = Date.now() - 60_000;
const run = (id, changes = {}) => {
  const created_at = new Date(baseTime - (runId - id) * 1000).toISOString();
  return {
    id,
    event: 'push',
    status: 'completed',
    conclusion: 'success',
    run_attempt: 1,
    created_at,
    run_started_at: created_at,
    ...changes,
  };
};
const current = run(runId, { status: 'in_progress', conclusion: null });

// GitHub's lists, GitHub's identity service and the cache Worker. `failing`
// names the list that GitHub does not answer.
function services({ verdicts = {}, runs, failing, fault }) {
  const calls = [];
  const request = async (url, options) => {
    const { hostname, pathname, searchParams } = new URL(url);
    if (hostname === 'cache.tuturuuu.com') {
      calls.push(options.method + ' ' + pathname);
      return new Response(null, { status: 201 });
    }
    if (hostname !== 'api.github.com') {
      calls.push('identity');
      return Response.json({ value: 'a.b.c' });
    }
    assert.equal(options.headers.authorization, 'Bearer github-token');
    const list = pathname.endsWith('/type-check.yaml/runs')
      ? 'runs'
      : searchParams.get('name');
    calls.push(list);
    if (list === failing) return fault();
    if (list === 'runs') return Response.json({ workflow_runs: runs });
    const artifacts = (verdicts[list] ?? []).map((id) => ({
      name: list,
      expired: false,
      workflow_run: { ...main, id },
    }));
    return Response.json({ total_count: artifacts.length, artifacts });
  };
  return { calls, request };
}

const wrote = ({ calls }) => calls.some((call) => !lists.includes(call));

test('a run that is still going stores its results after good earlier runs', async (t) => {
  const { env, file } = fixture(t);
  const hub = services({
    verdicts: { [names.good]: [earlier] },
    runs: [current, run(earlier)],
  });
  assert.deepEqual(await send(env, event, file, hub.request), {
    result: 'stored',
  });
  // Main is judged first, with one request for each list.
  assert.deepEqual(hub.calls, [
    ...lists,
    'identity',
    'PUT /v1/snapshots/type-check',
  ]);
});

test('a lower run ID can start later and carry the newest verdict', async (t) => {
  const { env, file } = fixture(t);
  const hub = services({
    verdicts: { [names.good]: [earlier - 1] },
    runs: [
      current,
      run(earlier),
      run(earlier - 1, {
        run_started_at: new Date(baseTime - 500).toISOString(),
      }),
    ],
  });
  assert.equal((await send(env, event, file, hub.request)).result, 'stored');
});

test('nothing is written while main leaves a doubt', async (t) => {
  const { env, file } = fixture(t);
  const good = { [names.good]: [earlier] };
  for (const [state, reason] of [
    [
      { verdicts: { ...good, [names.stop]: [earlier - 5] } },
      /stopped by a contradiction/,
    ],
    // The verdict of the previous finished run is missing.
    [{ verdicts: { [names.good]: [earlier - 1] } }, /no good verdict/],
    [{ verdicts: good, runs: [current] }, /No recent finished run/],
  ]) {
    const hub = services({
      runs: [current, run(earlier), run(earlier - 1)],
      ...state,
    });
    const { result, reason: text } = await send(env, event, file, hub.request);
    assert.equal(result, 'held');
    assert.match(text, reason);
    assert.equal(wrote(hub), false);
  }
});

test('nothing is written if GitHub does not answer one of the lists', async (t) => {
  const { env, file } = fixture(t);
  for (const failing of lists)
    for (const fault of [
      () => new Response(null, { status: 503 }),
      () => new Response(null, { status: 403 }),
      () => new Response('not json'),
      () => {
        throw new TypeError('fetch failed');
      },
    ]) {
      const hub = services({
        verdicts: { [names.good]: [earlier] },
        runs: [current, run(earlier)],
        failing,
        fault,
      });
      const { result } = await send(env, event, file, hub.request);
      assert.equal(result, 'held', failing);
      assert.equal(hub.calls.at(-1), failing);
      assert.equal(wrote(hub), false);
    }
});

test('a run that may not write asks nobody', async (t) => {
  const { env, file } = fixture(t);
  const never = async () => assert.fail('no request expected');
  for (const changes of [
    { SNAPSHOT_WRITER: '' },
    { GITHUB_EVENT_NAME: 'pull_request', GITHUB_REF: 'refs/pull/7/merge' },
    { GITHUB_RUN_ATTEMPT: '2' },
  ])
    assert.deepEqual(await send({ ...env, ...changes }, event, file, never), {
      result: 'refused',
    });
});

test('the job writes only through the check of earlier runs', () => {
  const { jobs } = readWorkflow('type-check.yaml');
  const job = jobs['write-shared-cache'];
  const step = job.steps.find(({ id }) => id === 'send');
  assert.equal(step.run, 'node scripts/ci/turbo-snapshot-send.js');
  assert.equal(step.env.GH_TOKEN, '${{ github.token }}');
  assert.equal(job.permissions.actions, 'read');
  assert.equal(job['continue-on-error'], true);
  // The writer alone offers no way around it.
  assert.doesNotMatch(
    fs.readFileSync(path.join(__dirname, 'turbo-snapshot-writer.js'), 'utf8'),
    /command === 'write'/
  );
});

test('a failed upload of a verdict is tried once more under the same name', () => {
  const { jobs } = readWorkflow('type-check.yaml');
  const { steps } = jobs['watch-snapshots'];
  const uploads = steps.filter(({ uses }) =>
    uses?.startsWith('actions/upload-artifact@')
  );
  assert.equal(uploads.length, 2);
  const [first, again] = uploads;
  assert.equal(steps.at(-1), again);
  assert.equal(first.id, 'upload');
  assert.equal(first['continue-on-error'], true);
  assert.equal(again['continue-on-error'], undefined);
  assert.equal(again.uses, first.uses);
  assert.deepEqual(again.with, first.with);
  assert.equal(first.with.name, '${{ steps.verdict.outputs.name }}');
  // Overwriting would delete a record that arrived although the step failed.
  assert.equal(first.with.overwrite, undefined);
  for (const [outcome, expected] of [
    ['failure', true],
    ['success', false],
    ['skipped', false],
  ])
    assert.equal(
      Boolean(evaluateExpression(again.if, { steps: { upload: { outcome } } })),
      expected,
      outcome
    );
});
