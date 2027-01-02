import assert from 'node:assert/strict';
import test from 'node:test';
import { offerNightly, withdrawNightly } from './nightly-publication.mjs';
import worker from './nightly.worker.mjs';
import { PUBLICATION_KEY } from './publication-state.mjs';

const app = 'com.tuturuuu.desktop.nightly';
const version = '1.1.27010201';
const candidate = {
  source: 'f'.repeat(40),
  build: '27010201',
  version,
  zipSha256: 'a'.repeat(64),
  dmgSha256: 'b'.repeat(64),
  cipherSha256: 'c'.repeat(64),
  engineSha256: 'd'.repeat(64),
};
const plan = {
  version,
  items: [{ key: 'fixed/zip', bytes: Buffer.from('zip') }],
  latest: JSON.stringify({
    app,
    version,
    build: 27010201,
    commit: candidate.source,
    files: {
      zip: { sha256: candidate.zipSha256 },
      image: { sha256: candidate.dmgSha256 },
    },
  }),
  feed: JSON.stringify({
    currentRelease: version,
    releases: [{ updateTo: { sha256: candidate.zipSha256 } }],
  }),
};
const now = () => new Date('2027-01-02T01:00:00.000Z');
const proofs = Object.fromEntries(
  ['signed', 'readBack', 'chat', 'installedUpdate'].map((stage, index) => [
    stage,
    {
      ...candidate,
      stage,
      run: 1,
      job: index + 1,
      passed: true,
      started: new Date(now().getTime() - 10_000 + index * 1000).toISOString(),
      finished: new Date(now().getTime() - 9000 + index * 1000).toISOString(),
      cases: ['new', 'replaced'],
      download: true,
      fromVersion: '1.1.26123102',
      fromZipSha256: 'e'.repeat(64),
    },
  ])
);
const approval = { ...candidate, authorized: true, action: 'publish' };
const options = { authorize: async () => approval, candidate, proofs, now };

function fixture() {
  const objects = new Map([['fixed/zip', plan.items[0].bytes]]);
  let etag = '0';
  let fail = false;
  async function call(method, key, headers, bytes) {
    if (method === 'GET')
      return objects.has(key)
        ? new Response(objects.get(key), { headers: { etag } })
        : new Response(null, { status: 404 });
    if (key !== PUBLICATION_KEY) {
      assert.match(key, /^publication-receipts\//u);
      assert.equal(headers['if-none-match'], '*');
      if (objects.has(key)) return new Response(null, { status: 412 });
      objects.set(key, bytes);
      return new Response();
    }
    if (
      objects.has(key)
        ? headers['if-match'] !== etag
        : headers['if-none-match'] !== '*'
    )
      return new Response(null, { status: 412 });
    objects.set(key, bytes);
    etag = String(Number(etag) + 1);
    if (fail) {
      fail = false;
      throw new Error('lost response');
    }
    return new Response();
  }
  const env = {
    NIGHTLY: {
      head: async () => null,
      get: async (key) =>
        objects.has(key)
          ? {
              text: async () => String(objects.get(key)),
            }
          : null,
    },
  };
  const get = (path) =>
    worker.fetch(
      new Request('https://tuturuuu.com/desktop/nightly/' + path),
      env
    );
  return {
    call,
    get,
    objects,
    loseResponse: () => {
      fail = true;
    },
  };
}

test('a committed write with a lost response exposes the same date in all views and retries keep it', async () => {
  const { call, get, loseResponse, objects } = fixture();
  assert.equal((await get('history.json')).status, 404);
  loseResponse();
  await assert.rejects(offerNightly(plan, call, options), /lost response/u);
  const latest = await (await get('latest.json')).json();
  const history = await (await get('history.json')).json();
  const feed = await (await get('latest/releases.json')).json();
  assert.equal(latest.published, options.now().toISOString());
  assert.equal(history.releases[0].published, latest.published);
  assert.equal(feed.releases[0].updateTo.pub_date, latest.published);
  const retried = await offerNightly(plan, call, {
    ...options,
    now: () => new Date('2027-01-02T02:00:00.000Z'),
  });
  assert.equal(retried.published, latest.published);
  const receipt = JSON.parse(
    String(objects.get(`publication-receipts/${version}.json`))
  );
  assert.equal(receipt.published, latest.published);
  assert.equal(receipt.evidence.zipSha256, candidate.zipSha256);
  assert.equal(receipt.evidence.tests.installedUpdate.job, 4);
});

test('a denied or concurrently withdrawn build cannot be offered', async () => {
  const { call, get } = fixture();
  await assert.rejects(
    offerNightly(plan, call, {
      ...options,
      authorize: async () => {
        throw new Error('stopped');
      },
    }),
    /stopped/u
  );
  await assert.rejects(
    offerNightly(plan, call, {
      ...options,
      authorize: async () => {
        await withdrawNightly(version, call);
        return approval;
      },
    }),
    /412/u
  );
  await assert.rejects(offerNightly(plan, call, options), /withdrawn/u);
  assert.equal((await get('latest.json')).status, 404);
});

test('withdrawal retains a dated entry and clears both pointers', async () => {
  const { call, get } = fixture();
  const entry = await offerNightly(plan, call, options);
  await withdrawNightly(version, call);
  assert.equal((await get('latest.json')).status, 404);
  assert.equal((await get('latest/releases.json')).status, 404);
  assert.deepEqual((await (await get('history.json')).json()).releases, [
    { ...entry, withdrawn: true },
  ]);
});

test('false, another build, or a different installed ZIP cannot publish', async () => {
  const { call, get } = fixture();
  for (const value of [
    false,
    { ...approval, build: '27010202' },
    { ...approval, action: 'sign' },
  ])
    await assert.rejects(
      offerNightly(plan, call, {
        ...options,
        authorize: async () => value,
      }),
      /exact Nightly publication decision/u
    );
  await assert.rejects(
    offerNightly(plan, call, {
      ...options,
      proofs: {
        ...proofs,
        installedUpdate: {
          ...proofs.installedUpdate,
          zipSha256: 'd'.repeat(64),
        },
      },
    }),
    /Different Nightly zip/u
  );
  assert.equal((await get('latest.json')).status, 404);
});

test('an offer does not move before its signed files are stored', async () => {
  const { call, objects } = fixture();
  objects.delete(plan.items[0].key);
  await assert.rejects(
    offerNightly(plan, call, options),
    /must be published first/u
  );
  assert.equal(objects.has(PUBLICATION_KEY), false);
});

function replacement() {
  const build = '27010202';
  const version = '1.1.' + build;
  const exact = { ...candidate, build, version };
  const latest = { ...JSON.parse(plan.latest), build: Number(build), version };
  const feed = JSON.parse(plan.feed);
  feed.currentRelease = version;
  return [
    {
      ...plan,
      version,
      latest: JSON.stringify(latest),
      feed: JSON.stringify(feed),
    },
    {
      ...options,
      candidate: exact,
      authorize: async () => ({ ...approval, build, version }),
      proofs: Object.fromEntries(
        Object.entries(proofs).map(([name, proof]) => [
          name,
          { ...proof, build, version },
        ])
      ),
    },
  ];
}

test('an existing newer offer and a legacy-only listing have distinct refusals', async () => {
  const { call, objects } = fixture();
  objects.set('current/latest.json', '{}');
  await assert.rejects(
    offerNightly(plan, call, options),
    /legacy Nightly pointers/u
  );
  objects.delete('current/latest.json');
  await offerNightly(...[replacement()[0], call, replacement()[1]]);
  await assert.rejects(offerNightly(plan, call, options), /overtaken/u);
});

test('a lost receipt is repaired before replacing a withdrawal, and conflicting retries refuse', async () => {
  const { call, objects, loseResponse } = fixture();
  loseResponse();
  await assert.rejects(offerNightly(plan, call, options), /lost response/u);
  const conflicting = {
    ...plan,
    latest: JSON.stringify({
      ...JSON.parse(plan.latest),
      files: { ...JSON.parse(plan.latest).files, extra: 'changed' },
    }),
  };
  await assert.rejects(offerNightly(conflicting, call, options), /differs/u);
  await withdrawNightly(version, call);
  const [next, settings] = replacement();
  await offerNightly(next, call, settings);
  assert.ok(objects.has(`publication-receipts/${version}.json`));
});

test('corrupt history is unavailable, never a successful response', async () => {
  const { get, objects } = fixture();
  objects.set(PUBLICATION_KEY, '{}');
  assert.equal((await get('history.json')).status, 503);
});
