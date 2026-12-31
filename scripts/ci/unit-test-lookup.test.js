const assert = require('node:assert/strict');
const { generateKeyPairSync } = require('node:crypto');
const test = require('node:test');
const { client } = require('./unit-test-github');
const {
  assertGoodVerdict,
  assertNotStopped,
  lookBack,
  storedResults,
} = require('./unit-test-lookup');
const {
  ago,
  apis,
  cite,
  commit,
  entry,
  github,
  history,
  hour,
  now,
  only,
  publicKey,
  result,
  run,
  sealed,
  toRecord,
  two,
} = require('./unit-test-reuse-test-helper');
const { lifetimeMs } = require('./unit-test-store');

test('a pull request needs the newest verdict of main to be good', async () => {
  const read = async (options) => {
    const reader = { github: github(options), publicKey, now };
    await assertNotStopped(reader.github);
    await assertGoodVerdict(reader);
  };
  await read({});
  // A newer run may already have signed while its last job still runs.
  await read({ runs: [run(51, { status: 'in_progress' }), run(49)] });
  for (const [options, message] of [
    [{ runs: [run(51), run(50)] }, /left no verdict/],
    [{ runs: [] }, /No finished run/],
    [{ runs: [run(51, { conclusion: 'cancelled' })] }, /No finished run/],
    [{ results: [] }, /left no verdict/],
    [{ stops: [entry(40)] }, /stopped/],
    [{ data: sealed({ good: false, reason: 'x', results: {} }) }, /Watcher: x/],
    [{ data: sealed({ run: 49 }) }, /another run/],
    [{ data: sealed({ commit: 'd'.repeat(40) }) }, /another run/],
    [{ data: sealed({ now: now - lifetimeMs }) }, /Expired/],
  ])
    await assert.rejects(read(options), message);
});

test('an earlier result keeps its run, commit and age', async () => {
  const source = history([
    [50, 1, only(cite)],
    [40, 23, only(apis)],
  ]);
  const files = await storedResults({ github: source, publicKey, now });
  assert.deepEqual(
    files.map(({ content }) => [content.run, content.expires - now]),
    [
      ['50', 23 * hour],
      ['40', hour],
    ]
  );
  assert.deepEqual(await toRecord(source), []);
  // One hour later the older one is gone, and main records it again.
  assert.deepEqual(await toRecord(source, now + hour), [apis]);
});

test('main records everything whose signed result cannot be read', async () => {
  const both = { results: { [cite]: result(), [apis]: result() } };
  assert.deepEqual(await toRecord(history([[50, 1, both]])), []);
  const good = history([[50, 1, both]]);
  const other = generateKeyPairSync('ed25519').privateKey;
  const foreign = { ...both, key: other };
  for (const [name, source] of Object.entries({
    none: history([]),
    stopped: {
      ...good,
      mainArtifacts: async (kind) =>
        kind === 'unit-test-stop'
          ? { own: [entry(45)], complete: true }
          : good.mainArtifacts(kind),
    },
    unreachable: {
      ...good,
      mainArtifacts: async () => Promise.reject(new Error('503')),
    },
    'one damaged file': {
      ...good,
      download: async () => Buffer.from('damaged'),
    },
    'signed by another key': history([[50, 1, foreign]]),
    'from another run': { ...good, download: async () => sealed({ run: 7 }) },
  }))
    assert.deepEqual(await toRecord(source), [cite, apis], name);
});

test('nothing from before a stop is used after it was lifted', async () => {
  const runs = [
    [50, 1, only(cite)],
    [40, 3, only(apis)],
  ];
  assert.deepEqual(await toRecord(history(runs)), []);
  // Run 45 found a wrong result. Its stop artifact is gone.
  const signed = [50, 45, 40].map((id) => entry(id));
  const all = [
    run(50, { updated_at: ago(1) }),
    run(45, { updated_at: ago(2) }),
    run(40, { updated_at: ago(3) }),
  ];
  const mark = (created_at) => ({ marks: [entry(45, { created_at })] });
  const from = (options) =>
    toRecord(history(runs, { runs: all, verdicts: signed, ...options }));
  assert.deepEqual(await from({}), []);
  assert.deepEqual(await from(mark(ago(2))), [apis]);
  // Run 50 overlapped with it and signed before the wrong result was found.
  assert.deepEqual(await from(mark(ago(0.5))), [cite, apis]);
});

test('a run that failed to sign its mark counts like a stop', async () => {
  const runs = [
    [50, 1, only(cite)],
    [40, 3, only(apis)],
  ];
  const from = (changes) =>
    toRecord(
      history(runs, {
        runs: [
          run(50, { updated_at: ago(1) }),
          run(45, { updated_at: ago(2), ...changes }),
          run(40, { updated_at: ago(3) }),
        ],
      })
    );
  assert.deepEqual(await from({}), [apis]);
  assert.deepEqual(await from({ conclusion: 'failure' }), [apis]);
  assert.deepEqual(await from({ conclusion: 'cancelled' }), [apis]);
  assert.deepEqual(await from({ updated_at: ago(0.5) }), [cite, apis]);
  const active = { status: 'in_progress', conclusion: null };
  assert.deepEqual(await from({ ...active, run_attempt: 2 }), [apis]);
  // A first attempt that still runs has not come to its verdict yet.
  assert.deepEqual(await from(active), []);
  // A result whose run is not listed cannot be placed.
  const lost = history(runs, { runs: [run(50, { updated_at: ago(1) })] });
  assert.deepEqual(await toRecord(lost), [apis]);
});

test('the newest result counts, and only a few files are opened', async () => {
  // Main moved on and back: the older result fits again but is not used.
  const moved = history([
    [50, 1, only(cite, two)],
    [40, 2, only(cite)],
  ]);
  assert.deepEqual(await toRecord(moved), [cite, apis]);
  const many = Array.from({ length: lookBack }, (_, i) => [
    90 - i,
    1,
    only(cite),
  ]);
  const long = history([...many, [10, 2, only(apis)]]);
  assert.deepEqual(await toRecord(long), [apis]);
  assert.equal(long.opened.length, lookBack);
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
