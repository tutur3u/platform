import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import test from 'node:test';
import { BUILD_STAMP_HEADER, stampValue } from './serving-worker-stamp.mjs';
import {
  freshIdentityFetch,
  qualifyTasksPreview,
} from './tasks-preview-qualification.mjs';

const origin = 'https://tasks.example.test';
const worker = 'tuturuuu-tasks';
const sourceSha = 'a'.repeat(40);
const previousSha = 'b'.repeat(40);
const unknownSha = 'c'.repeat(40);
const version = '11111111-1111-4111-8111-111111111111';
const previousVersion = '22222222-2222-4222-8222-222222222222';
const stamp = stampValue(worker, version);
const previousStamp = stampValue(worker, previousVersion);
const settled = Array(5).fill(sourceSha);
const probe = '/api/build-info';

function buildInfo(commitHash, headers = {}) {
  if (commitHash === null) return new Response('malformed', { status: 502 });
  return Response.json(
    { appName: 'tasks', commitHash },
    { headers: { 'x-tuturuuu-runtime': 'native', ...headers } }
  );
}

function fixture(
  sequence,
  {
    smokePasses = true,
    pageStamp,
    smokeIdentity,
    fallback = sourceSha,
    clockStep,
    responseMs = 0,
    smokeMs = 0,
    endsAt,
  } = {}
) {
  let time = 0;
  let rounds = 0;
  let calls = 0;
  const smokeStarts = [];
  const evidence = [];
  const remaining = [...sequence];
  return {
    evidence,
    smokeStarts,
    counts: () => ({ calls, rounds, time }),
    run: () =>
      qualifyTasksPreview({
        origin,
        worker,
        sourceSha,
        previousSha,
        version,
        previousVersion,
        stagedAt: time,
        endsAt,
        now: () => time,
        pause: async (ms) => {
          time += clockStep ?? ms;
        },
        async fetchIdentity(_url, init) {
          calls++;
          if (init.smoke) return buildInfo(smokeIdentity);
          time += responseMs;
          const next = remaining.length ? remaining.shift() : fallback;
          if (next instanceof Error) throw next;
          if (typeof next === 'function') return next();
          return buildInfo(next);
        },
        async fetchSmoke() {
          const value = Array.isArray(pageStamp)
            ? pageStamp[rounds - 1]
            : pageStamp;
          const headers = value ? { [BUILD_STAMP_HEADER]: value } : {};
          return new Response('tasks', { headers });
        },
        async runSmoke(fetcher) {
          smokeStarts.push({ calls, time });
          rounds++;
          time += smokeMs;
          await fetcher(origin + '/robots.txt');
          if (smokeIdentity !== undefined)
            await fetcher(origin + probe, { smoke: true });
          return { ok: smokePasses, round: rounds };
        },
        smokeMatches: ({ ok }) => ok,
        record: (entry) => evidence.push(entry),
      }),
  };
}

test('candidate then old breaks the run before smoke', async () => {
  const f = fixture([sourceSha, previousSha, ...settled, ...settled]);
  await f.run();
  assert.deepEqual(f.smokeStarts, [{ calls: 7, time: 15_000 }]);
  assert.deepEqual(f.counts(), { calls: 12, rounds: 1, time: 25_000 });
});

test('old then candidate is admitted only after five exact consecutive replies', async () => {
  const f = fixture([previousSha, ...settled, ...settled]);
  await f.run();
  assert.deepEqual(f.smokeStarts, [{ calls: 6, time: 12_500 }]);
});

test('fewer than five replies cannot settle even when ten seconds elapsed', async () => {
  const f = fixture([], { responseMs: 3_000 });
  await f.run();
  assert.deepEqual(f.smokeStarts, [{ calls: 5, time: 25_000 }]);
});

test('five quick replies cannot settle before ten seconds', async () => {
  const f = fixture([], { clockStep: 1_000 });
  await f.run();
  assert.deepEqual(f.smokeStarts, [{ calls: 11, time: 10_000 }]);
});

test('unreadable and cached replies reset the candidate run', async () => {
  const cached = () =>
    buildInfo(sourceSha, { 'cf-cache-status': 'HIT', age: '0' });
  const f = fixture([
    sourceSha,
    cached,
    sourceSha,
    new Error('fixture transport'),
    null,
    ...settled,
  ]);
  await f.run();
  assert.deepEqual(f.smokeStarts, [{ calls: 10, time: 22_500 }]);
});

test('a cache hit cannot complete four fresh candidate replies', async () => {
  const cached = () =>
    buildInfo(sourceSha, { 'cf-cache-status': 'HIT', age: '0' });
  const f = fixture([...settled.slice(1), cached, ...settled]);
  await f.run();
  assert.deepEqual(f.smokeStarts, [{ calls: 10, time: 22_500 }]);
});

test('declared old Worker version cannot settle a candidate commit stamp', async () => {
  const oldWorker = () =>
    buildInfo(sourceSha, { [BUILD_STAMP_HEADER]: previousStamp });
  const f = fixture([sourceSha, oldWorker, ...settled, ...settled]);
  await f.run();
  assert.deepEqual(f.smokeStarts, [{ calls: 7, time: 15_000 }]);
});

for (const [name, input] of [
  [
    'alternating',
    Array.from({ length: 48 }, (_, i) =>
      i % 2 === 0 ? sourceSha : previousSha
    ),
  ],
  ['only old', []],
]) {
  test(`${name} replies fail closed after the 120-second settling budget`, async () => {
    const f = fixture(input, { fallback: previousSha });
    await assert.rejects(f.run(), /did not settle within 120 seconds/);
    assert.equal(f.counts().rounds, 0);
    assert.equal(f.counts().time, 120_000);
  });
}

test('an unknown third commit stops immediately', async () => {
  const f = fixture([sourceSha, unknownSha, ...settled]);
  await assert.rejects(f.run(), /Unexpected Tasks preview commit/);
  assert.equal(f.counts().calls, 2);
  assert.equal(f.counts().rounds, 0);
});

test('an old reply after green smoke voids the entire round and starts it again', async () => {
  const f = fixture([...settled, previousSha, ...settled, ...settled]);
  assert.equal((await f.run()).round, 2);
  assert.deepEqual(
    f.smokeStarts.map(({ calls }) => calls),
    [5, 11]
  );
  assert.equal(f.evidence.filter(({ phase }) => phase === 'after').length, 6);
  assert.deepEqual(
    f.evidence.filter(({ type }) => type === 'void-smoke'),
    [{ type: 'void-smoke', round: 1, reason: 'post-smoke-old' }]
  );
});

test('an old Worker stamp on a green smoke response voids the round', async () => {
  const f = fixture([], { pageStamp: [previousStamp, stamp] });
  assert.equal((await f.run()).round, 2);
  assert.ok(
    f.evidence.some(
      ({ type, workerVersion }) =>
        type === 'smoke-response' && workerVersion === previousStamp
    )
  );
});

test('third commit in the smoke identity aborts instead of retrying', async () => {
  const f = fixture([], { smokeIdentity: unknownSha });
  await assert.rejects(f.run(), /Unexpected Tasks preview commit/);
  assert.equal(f.counts().rounds, 1);
});

test('a third void round fails closed', async () => {
  const f = fixture(
    Array.from({ length: 3 }, () => [...settled, previousSha]).flat()
  );
  await assert.rejects(f.run(), /void in all three rounds/);
  assert.equal(f.counts().rounds, 3);
});

test('a real smoke failure is never retried even with an old version stamp', async () => {
  const f = fixture([], { smokePasses: false, pageStamp: previousStamp });
  await assert.rejects(f.run(), /version override smoke failed/);
  assert.equal(f.counts().rounds, 1);
  assert.equal(f.counts().calls, 5);
});

test('one absolute deadline covers every round and smoke request', async () => {
  const slow = Array(34).fill(previousSha);
  const f = fixture([
    ...slow,
    ...settled,
    previousSha,
    ...slow,
    ...settled,
    previousSha,
    ...slow,
    ...settled,
  ]);
  await assert.rejects(f.run(), /qualification timed out/);
  assert.equal(f.counts().rounds, 2);
  assert.equal(f.counts().time, 240_000);

  const overdueSmoke = fixture([], { smokeMs: 240_000 });
  await assert.rejects(overdueSmoke.run(), /qualification timed out/);
});

test('the qualification deadline respects an earlier release or lease deadline', async () => {
  const f = fixture([], { endsAt: 15_000 });
  await assert.rejects(f.run(), /qualification timed out/);
  assert.equal(f.counts().rounds, 1);
  assert.equal(f.counts().time, 15_000);
});

test('a failed proof retains only allowlisted evidence for HTTP and transport attempts', async () => {
  const identified = () =>
    buildInfo(unknownSha, {
      [BUILD_STAMP_HEADER]: stamp,
      'cf-ray': '1234567890abcdef-SIN',
      'cf-cache-status': 'DYNAMIC',
      age: '0',
      'set-cookie': 'private-fixture-cookie',
    });
  const f = fixture([new Error('private-fixture-error'), identified]);
  await assert.rejects(f.run(), /Unexpected Tasks preview commit/);
  assert.deepEqual(f.evidence, [
    {
      type: 'identity',
      elapsedMs: 0,
      round: 1,
      phase: 'before',
      commit: null,
      workerVersion: null,
      ray: null,
      location: null,
      cache: null,
      age: null,
      status: null,
      readable: false,
    },
    {
      type: 'identity',
      elapsedMs: 2_500,
      round: 1,
      phase: 'before',
      commit: unknownSha,
      workerVersion: stamp,
      ray: '1234567890abcdef-SIN',
      location: 'SIN',
      cache: 'DYNAMIC',
      age: 0,
      status: 200,
      readable: true,
    },
  ]);
});

test('identity reads use an unpooled HTTPS connection', async () => {
  const calls = [];
  function open(url, options, done) {
    calls.push({ url, options });
    const request = new EventEmitter();
    request.end = () => {
      const incoming = Readable.from([Buffer.from('{}')]);
      incoming.statusCode = 200;
      incoming.headers = { 'content-type': 'application/json' };
      done(incoming);
    };
    return request;
  }
  const signal = new AbortController().signal;
  const url = new URL(origin + probe);
  const headers = new Headers({ 'cache-control': 'no-cache, no-store' });
  const run = () => freshIdentityFetch(url, { headers, signal }, open);
  assert.deepEqual(await (await run()).json(), {});
  assert.deepEqual(await (await run()).json(), {});
  assert.deepEqual(
    calls,
    Array(2).fill({
      url,
      options: {
        agent: false,
        headers: { 'cache-control': 'no-cache, no-store' },
        signal,
        method: 'GET',
      },
    })
  );
});

test('the Tasks publisher saves each sample and qualifies before the activation write', () => {
  const publisher = readFileSync(
    new URL('./tasks-native-publish.mjs', import.meta.url),
    'utf8'
  );
  assert.match(
    publisher,
    /fetchIdentity: request\(candidate, freshIdentityFetch\)/u
  );
  assert.match(
    publisher,
    /uncached\.searchParams\.set\('_tasks_release_check', randomUUID\(\)\)/u
  );
  assert.match(publisher, /version \? 'no-cache, no-store' : 'no-cache'/u);
  assert.match(
    publisher,
    /await qualifyTasksPreview\(\{[\s\S]*?receipt\.previewEvidence\.push\(entry\);\s+save\(receipt\);[\s\S]*?await setTraffic\(\s+receipt,\s+'activate'/u
  );
});
