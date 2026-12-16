import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assetUploadPlan,
  expectedCfUserAgent,
  gatedSatelliteUpload,
} from './satellite-upload-gate.mjs';

// The gate's asset budget, sized from the provider's own session answer the
// way cf 1.0.0 uploads: bulk mode posts each bucket to
// `assets/upload?base64=true`; per-file mode (JWT claim
// `wrangler_single_asset_uploads`) posts each hash to `assets/upload/<hash>`.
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
const perFileJwt = jwtWith({ wrangler_single_asset_uploads: true });

/** Drive one gated run; `steps` gets a `send(route, init)` returning the status. */
async function run({ manifest, session, steps }) {
  const calls = { forwarded: [], fences: [] };
  await gatedSatelliteUpload({
    account,
    worker,
    token: 'synthetic-write-token',
    reserve: async (phase) => calls.fences.push(`reserve:${phase}`),
    verifyDeployment: async () => calls.fences.push('verify'),
    revalidate: async () => calls.fences.push('revalidate'),
    cloudflare: async (url, { method }) => {
      calls.forwarded.push(`${method} ${url.pathname}${url.search}`);
      return Response.json({
        success: true,
        result: url.pathname.endsWith('/assets-upload-session')
          ? session
          : { jwt: session.jwt },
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
  // Fences: the session fully, then asset POSTs reuse a fresh fence.
  assert.ok(calls.fences.filter((f) => f === 'reserve:assets').length <= 3);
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
  assert.deepEqual(statuses, [409, 409, 200, 409]);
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

test('nothing to upload leaves no asset budget', async () => {
  const list = hashes(1);
  let status;
  await run({
    manifest: manifestFor(list),
    session: { jwt: bulkJwt },
    steps: async ({ send }) => {
      status = await send(`${uploads}?base64=true`, { jwt: bulkJwt });
    },
  });
  assert.equal(status, 409);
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
  assert.throws(() =>
    assetUploadPlan(
      Buffer.from(manifestFor(hashes(20_001))),
      Buffer.from(JSON.stringify({ result: { jwt: bulkJwt } }))
    )
  );
});
