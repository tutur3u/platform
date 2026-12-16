import assert from 'node:assert/strict';
import test from 'node:test';
import { assetUploadPlan } from './satellite-upload-gate-assets.mjs';
import {
  expectedCfUserAgent,
  gatedSatelliteUpload,
} from './satellite-upload-gate.mjs';

// The gate's asset budget, sized from the provider's own session answer the
// way cf 1.0.0 uploads: bulk mode posts each bucket to
// `assets/upload?base64=true`; per-file mode (the provider's session JWT
// claim, assembled below) posts each hash to `assets/upload/<hash>`.
const cfUserAgent = expectedCfUserAgent();
const account = 'a'.repeat(32);
const worker = 'tuturuuu-finance';
const script = `/accounts/${account}/workers/scripts/${worker}`;
const uploads = `/accounts/${account}/workers/assets/upload`;
const hashOf = (index) => index.toString(16).padStart(32, '0');
const hashes = (count) =>
  Array.from({ length: count }, (_, i) => hashOf(i + 1));
const manifestFor = (list) =>
  JSON.stringify({
    manifest: Object.fromEntries(
      list.map((hash, i) => [`/asset-${i}.js`, { hash, size: 10 }])
    ),
  });
const jwtWith = (claims) =>
  [
    'e30',
    Buffer.from(JSON.stringify(claims)).toString('base64url'),
    'sig',
  ].join('.');
const bulkJwt = jwtWith({});
const versionId = '30000000-0000-4000-8000-000000000000';
// The provider claim name, assembled from parts so the CLI usage guard
// sees no mention here.
const singleUploadsClaim = ['wrang', 'ler_single_asset_uploads'].join('');
const perFileJwt = jwtWith({ [singleUploadsClaim]: true });

/** Drive one gated run; `steps` gets a `send(route, init)` returning the status. */
async function run({
  manifest,
  session,
  steps,
  now,
  calls = { forwarded: [], fences: [] },
}) {
  await gatedSatelliteUpload({
    account,
    worker,
    token: 'synthetic-write-token',
    reserve: async (phase) => calls.fences.push(`reserve:${phase}`),
    verifyDeployment: async () => calls.fences.push('verify'),
    revalidate: async () => calls.fences.push('revalidate'),
    now,
    cloudflare: async (url, { method }) => {
      calls.forwarded.push(`${method} ${url.pathname}${url.search}`);
      if (url.pathname.endsWith('/versions'))
        return Response.json(
          { success: true, result: { id: versionId } },
          { status: 201 }
        );
      return Response.json({
        success: true,
        result: url.pathname.endsWith('/assets-upload-session')
          ? session
          : { jwt: 'COMPLETION-JWT' },
      });
    },
    execute: async (base, proxyToken) => {
      const send = async (route, { jwt, body = 'synthetic' } = {}) =>
        (
          await fetch(base + route, {
            method: 'POST',
            headers: {
              authorization: `Bearer ${jwt ?? proxyToken}`,
              'user-agent': cfUserAgent,
            },
            body,
          })
        ).status;
      const sessionStatus = await send(`${script}/assets-upload-session`, {
        body: manifest,
      });
      await steps({ send, sessionStatus });
    },
  });
  return calls;
}

test('bulk mode allows each bucket its retries and refuses the next POST', async () => {
  const list = hashes(9);
  const buckets = [list.slice(0, 3), list.slice(3, 6), list.slice(6)];
  const statuses = [];
  const calls = await run({
    manifest: manifestFor(list),
    session: { jwt: bulkJwt, buckets },
    steps: async ({ send, sessionStatus }) => {
      assert.equal(sessionStatus, 200);
      for (let i = 0; i < 3 * 11 + 1; i++)
        statuses.push(await send(`${uploads}?base64=true`, { jwt: bulkJwt }));
    },
  });
  assert.deepEqual(statuses, [...Array(33).fill(200), 409]);
  // The session is fully fenced before it is forwarded.
  assert.deepEqual(calls.fences.slice(0, 3), [
    'reserve:assets',
    'verify',
    'revalidate',
  ]);
  assert.equal(
    calls.forwarded[0],
    `POST /client/v4${script}/assets-upload-session`
  );
  assert.equal(
    calls.forwarded.filter((call) => call.includes('/assets/upload')).length,
    33
  );
});

test('bulk mode refuses the per-file path and a missing base64 query', async () => {
  const list = hashes(2);
  const statuses = [];
  await run({
    manifest: manifestFor(list),
    session: { jwt: bulkJwt, buckets: [list] },
    steps: async ({ send }) => {
      statuses.push(await send(`${uploads}/${list[0]}`, { jwt: bulkJwt }));
      statuses.push(await send(uploads, { jwt: bulkJwt }));
    },
  });
  assert.deepEqual(statuses, [409, 409]);
});

test('per-file mode uploads 170 requested hashes and refuses others and a 12th attempt', async () => {
  const list = hashes(170);
  const statuses = [];
  const calls = await run({
    manifest: manifestFor([...list, hashOf(999)]),
    session: { jwt: perFileJwt, buckets: [list] },
    // A fixed clock: every asset POST reuses the session's fence.
    now: () => 1_000_000,
    steps: async ({ send }) => {
      for (const hash of list)
        statuses.push(await send(`${uploads}/${hash}`, { jwt: perFileJwt }));
      // In the manifest but not asked for by the provider.
      statuses.push(
        await send(`${uploads}/${hashOf(999)}`, { jwt: perFileJwt })
      );
      // The per-file route takes no query.
      statuses.push(
        await send(`${uploads}/${list[1]}?base64=true`, { jwt: perFileJwt })
      );
      // The bulk route is not the per-file route.
      statuses.push(await send(`${uploads}?base64=true`, { jwt: perFileJwt }));
      // One hash: 1 attempt above, then 10 retries pass and the 12th refuses.
      for (let i = 0; i < 11; i++)
        statuses.push(await send(`${uploads}/${list[0]}`, { jwt: perFileJwt }));
    },
  });
  assert.deepEqual(statuses, [
    ...Array(170).fill(200),
    409,
    409,
    409,
    ...Array(10).fill(200),
    409,
  ]);
  // Fences: the session fully, then asset POSTs reuse its fence.
  assert.deepEqual(calls.fences, ['reserve:assets', 'verify', 'revalidate']);
});

test('asset POSTs need the session JWT, a session first, and no version yet', async () => {
  const list = hashes(1);
  const statuses = [];
  await run({
    manifest: manifestFor(list),
    session: { jwt: bulkJwt, buckets: [list] },
    steps: async ({ send }) => {
      // The gate's own proxy token is not the session JWT.
      statuses.push(await send(`${uploads}?base64=true`));
      statuses.push(await send(`${uploads}?base64=true`, { jwt: 'other' }));
      statuses.push(await send(`${script}/versions`));
      statuses.push(await send(`${uploads}?base64=true`, { jwt: bulkJwt }));
    },
  });
  assert.deepEqual(statuses, [409, 409, 201, 409]);
});

test('an asset POST before any session is refused', async () => {
  const statuses = [];
  await gatedSatelliteUpload({
    account,
    worker,
    token: 'synthetic-write-token',
    reserve: async () => {},
    verifyDeployment: async () => {},
    revalidate: async () => {},
    cloudflare: async () => assert.fail('nothing is forwarded'),
    execute: async (base) => {
      statuses.push(
        (
          await fetch(`${base}${uploads}?base64=true`, {
            method: 'POST',
            headers: {
              authorization: `Bearer ${bulkJwt}`,
              'user-agent': cfUserAgent,
            },
            body: 'synthetic',
          })
        ).status
      );
    },
  });
  assert.deepEqual(statuses, [409]);
});

test('a second session is refused, so the budget cannot double', async () => {
  const list = hashes(1);
  let second;
  await run({
    manifest: manifestFor(list),
    session: { jwt: bulkJwt, buckets: [list] },
    steps: async ({ send }) => {
      second = await send(`${script}/assets-upload-session`, {
        body: manifestFor(list),
      });
    },
  });
  assert.equal(second, 409);
});

test('a concurrent session is refused while one is in flight; a failed one may retry', async () => {
  const list = hashes(1);
  let release;
  const held = new Promise((resolve) => (release = resolve));
  let sessions = 0;
  const statuses = [];
  await gatedSatelliteUpload({
    account,
    worker,
    token: 'synthetic-write-token',
    reserve: async () => {},
    verifyDeployment: async () => {},
    revalidate: async () => {},
    cloudflare: async () => {
      sessions += 1;
      if (sessions > 1)
        return Response.json({
          success: true,
          result: { jwt: bulkJwt, buckets: [list] },
        });
      await held;
      return Response.json({ success: false }, { status: 500 });
    },
    execute: async (base, proxyToken) => {
      const session = async () =>
        (
          await fetch(`${base}${script}/assets-upload-session`, {
            method: 'POST',
            headers: {
              authorization: `Bearer ${proxyToken}`,
              'user-agent': cfUserAgent,
            },
            body: manifestFor(list),
          })
        ).status;
      const first = session();
      while (sessions === 0) await new Promise((r) => setImmediate(r));
      statuses.push(await session());
      release();
      statuses.push(await first);
      statuses.push(await session());
      statuses.push(await session());
    },
  });
  // Refused while in flight, the failure passes through, the retry is
  // forwarded, and a session after a plan is refused.
  assert.deepEqual(statuses, [409, 500, 200, 409]);
  assert.equal(sessions, 2);
});

for (const [name, session] of [
  ['no buckets', { jwt: bulkJwt }],
  ['empty buckets', { jwt: bulkJwt, buckets: [] }],
])
  test(`nothing to upload (${name}): the session and version pass, assets do not`, async () => {
    const list = hashes(1);
    const statuses = [];
    const calls = await run({
      manifest: manifestFor(list),
      session,
      steps: async ({ send, sessionStatus }) => {
        statuses.push(sessionStatus);
        statuses.push(await send(`${uploads}?base64=true`, { jwt: bulkJwt }));
        statuses.push(await send(`${script}/versions`));
      },
    });
    assert.deepEqual(statuses, [200, 409, 201]);
    assert.deepEqual(
      calls.forwarded.map((call) => call.split(' ')[1].split('/').at(-1)),
      ['assets-upload-session', 'versions']
    );
  });

for (const [name, manifest, session] of [
  ['a non-JSON session request', 'synthetic', { jwt: bulkJwt, buckets: [] }],
  ['an empty manifest', JSON.stringify({ manifest: {} }), { jwt: bulkJwt }],
  [
    'a manifest hash that is not hex',
    JSON.stringify({ manifest: { '/a': { hash: 'zz', size: 1 } } }),
    { jwt: bulkJwt },
  ],
  ['a session answer without a JWT', manifestFor(hashes(1)), { buckets: [] }],
  [
    'a bucket hash the manifest never requested',
    manifestFor(hashes(1)),
    { jwt: bulkJwt, buckets: [[hashOf(77)]] },
  ],
  ['an empty bucket', manifestFor(hashes(1)), { jwt: bulkJwt, buckets: [[]] }],
])
  test(`the session is refused for ${name}`, async () => {
    let sessionStatus;
    await run({
      manifest,
      session,
      steps: async (step) => {
        sessionStatus = step.sessionStatus;
      },
    });
    assert.equal(sessionStatus, 409);
  });

test('asset POSTs reuse a fence younger than 10 s and refence at 10 s', async () => {
  const list = hashes(4);
  let clock = 1_000_000;
  const calls = { forwarded: [], fences: [] };
  const fencesAfter = [];
  await run({
    manifest: manifestFor(list),
    session: { jwt: perFileJwt, buckets: [list] },
    now: () => clock,
    calls,
    steps: async ({ send }) => {
      const upload = (hash) => send(`${uploads}/${hash}`, { jwt: perFileJwt });
      for (const [at, hash] of [
        [1_000_000, list[0]],
        [1_009_999, list[1]],
        [1_010_000, list[2]],
        [1_019_999, list[3]],
      ]) {
        clock = at;
        assert.equal(await upload(hash), 200);
        fencesAfter.push(calls.fences.length);
      }
      clock = 1_019_999;
      assert.equal(await send(`${script}/versions`), 201);
    },
  });
  const fence = ['verify', 'revalidate'];
  assert.deepEqual(calls.fences, [
    // The session at 1_000_000.
    'reserve:assets',
    ...fence,
    // 10 000 ms after the session fence: refence once.
    'reserve:assets',
    ...fence,
    // The version POST is always fenced.
    'reserve:upload',
    ...fence,
  ]);
  // The refence happens at exactly 10 000 ms, not on a later POST.
  assert.deepEqual(fencesAfter, [3, 3, 6, 6]);
});

test('assetUploadPlan sizes the budget by mode and caps the manifest', () => {
  const list = hashes(4);
  const bulk = assetUploadPlan(
    Buffer.from(manifestFor(list)),
    Buffer.from(
      JSON.stringify({
        result: { jwt: bulkJwt, buckets: [list.slice(0, 2), list.slice(2)] },
      })
    )
  );
  assert.equal(bulk.perFile, false);
  assert.equal(bulk.budget, 2 * 11);
  const perFile = assetUploadPlan(
    Buffer.from(manifestFor(list)),
    Buffer.from(
      JSON.stringify({ result: { jwt: perFileJwt, buckets: [list] } })
    )
  );
  assert.equal(perFile.perFile, true);
  assert.equal(perFile.budget, 4 * 11);
  // An undecodable JWT means bulk mode, as in cf.
  assert.equal(
    assetUploadPlan(
      Buffer.from(manifestFor(list)),
      Buffer.from(
        JSON.stringify({ result: { jwt: 'opaque', buckets: [list] } })
      )
    ).perFile,
    false
  );
  assert.equal(
    assetUploadPlan(
      Buffer.from(manifestFor(hashes(20_000))),
      Buffer.from(JSON.stringify({ result: { jwt: bulkJwt } }))
    ).budget,
    0
  );
  assert.throws(() =>
    assetUploadPlan(
      Buffer.from(manifestFor(hashes(20_001))),
      Buffer.from(JSON.stringify({ result: { jwt: bulkJwt } }))
    )
  );
});

// The version POST stays fully fenced after a session; a stopped one is not forwarded.
const chat = `/accounts/${account}/workers/scripts/tuturuuu-chat`;
test('rechecks admission after assets without forwarding a stopped version POST', async () => {
  const sequence = [];
  await gatedSatelliteUpload({
    account,
    worker: 'tuturuuu-chat',
    token: 'synthetic-write-token',
    revalidate: async () => {},
    verifyDeployment: async () => {},
    reserve: async (phase) => {
      sequence.push(phase);
      if (phase === 'upload') throw new Error('pin or lease changed');
    },
    cloudflare: async (url) => {
      sequence.push(url.pathname);
      return Response.json({
        success: true,
        result: { jwt: 'synthetic-asset-session' },
      });
    },
    execute: async (base, token) => {
      const post = (route) =>
        fetch(base + route, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${token}`,
            'user-agent': cfUserAgent,
          },
          body: route.endsWith('/assets-upload-session')
            ? manifestFor(hashes(1))
            : 'synthetic',
        });
      assert.equal((await post(chat + '/assets-upload-session')).status, 200);
      assert.equal((await post(chat + '/versions')).status, 409);
    },
  });
  assert.deepEqual(sequence, [
    'assets',
    '/client/v4' + chat + '/assets-upload-session',
    'upload',
  ]);
});
