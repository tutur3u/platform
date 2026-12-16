import assert from 'node:assert/strict';
import test from 'node:test';
import { comparisonFor } from './github-compare-test-fixtures.mjs';
import { pinWorldsRelease, worldsPresence } from './worlds-release-pin.mjs';

const ACCOUNT = 'e8912e2867beecc673d171907bf09649';
const source = 'a'.repeat(40);
const live = 'b'.repeat(40);
const versionId = '11111111-2222-3333-4444-555555555555';
const env = {
  CLOUDFLARE_ACCOUNT_ID: ACCOUNT,
  CLOUDFLARE_API_TOKEN: 'fixture-token',
  GITHUB_SHA: source,
  GH_TOKEN: 'fixture-gh-token',
};

function provider({ versions, message = live }) {
  const calls = [];
  const fetcher = async (url, init) => {
    calls.push(url);
    assert.equal(init.headers.authorization, 'Bearer fixture-token');
    assert.ok(url.includes('/workers/scripts/tuturuuu-worlds/'));
    if (url.endsWith('/deployments')) {
      return Response.json({
        success: true,
        result: { deployments: [{ id: 'deployment-1', versions }] },
      });
    }
    return Response.json({
      success: true,
      result: { id: versionId, annotations: { 'workers/message': message } },
    });
  };
  return { fetcher, calls };
}

const whole = [{ version_id: versionId, percentage: 100 }];

const vid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const release = (number, message = live, etag = 'e1') => ({
  id: vid(number),
  number,
  annotations: { 'workers/triggered_by': 'upload', 'workers/message': message },
  resources: { script: { etag } },
});
const copy = (number, etag = 'e1') => ({
  id: vid(number),
  number,
  annotations: { 'workers/triggered_by': 'secret' },
  resources: { script: { etag } },
});

/**
 * A Worker serving `serving` out of `versions` (newest first). The list
 * honours `per_page`; `listing` and `answer` override the list and a version
 * read.
 */
function secretProvider({
  versions,
  serving = versions[0],
  listing = {},
  answer = (id) => versions.find((version) => version.id === id),
}) {
  const fetcher = async (url) => {
    if (url.endsWith('/deployments'))
      return Response.json({
        success: true,
        result: {
          deployments: [
            {
              id: 'deployment-1',
              versions: [{ version_id: serving.id, percentage: 100 }],
            },
          ],
        },
      });
    const perPage = url.match(/\/versions\?per_page=(\d+)$/u)?.[1];
    if (perPage)
      return Response.json({
        success: true,
        result: {
          items: versions
            .slice(0, Number(perPage))
            .map(({ id, number }) => ({ id, number })),
        },
        ...listing,
      });
    const id = url.match(/\/versions\/([^/?]+)$/u)?.[1];
    return Response.json({ success: true, result: answer(id) ?? {} });
  };
  return { fetcher };
}

const pin = (options, status = 'behind') =>
  pinWorldsRelease({
    env,
    fetcher: secretProvider(options).fetcher,
    compareFetcher: (url) => Response.json(comparisonFor(url, status)),
  });

test('a serving secret version is traced to the release it copies', async () => {
  const receipt = await pin({ versions: [copy(2), release(1)] });
  assert.equal(receipt.liveSource, live);
  assert.equal(receipt.rollbackVersion, vid(2));
  // The slot mint and the signer switch each add a copy.
  const chain = [copy(3), copy(2), release(1, `worlds ${live}`)];
  assert.equal((await pin({ versions: chain })).liveSource, live);
  // A newer staged upload does not change what the serving copy holds.
  const staged = [release(3, 'c'.repeat(40)), copy(2), release(1)];
  const behind = await pin({ versions: staged, serving: staged[1] });
  assert.equal(behind.liveSource, live);
  assert.equal(behind.rollbackVersion, vid(2));
  // The traced release still refuses a downgrade.
  for (const status of ['ahead', 'diverged'])
    await assert.rejects(
      () => pin({ versions: [copy(2), release(1)] }, status),
      /downgrade/
    );
});

test('an unproven serving secret version refuses', async () => {
  const refusals = [
    [
      { versions: [copy(2), release(1, live, 'e2')] },
      /does not carry the code/,
    ],
    [{ versions: [copy(2), release(1, null)] }, /names no release commit/],
    [{ versions: [copy(2), release(1, `mind ${live}`)] }, /names no release/],
    [
      {
        versions: [copy(2), release(1)],
        listing: { result_info: { page: 2 } },
      },
      /are unreadable/,
    ],
    [
      {
        versions: [copy(2), release(1)],
        answer: (id) =>
          id === vid(1) ? { ...release(1), id: vid(9) } : copy(2),
      },
      /readback mismatch/,
    ],
    [
      {
        versions: [copy(2), release(1)],
        answer: (id) =>
          id === vid(1) ? { ...release(1), number: '1' } : copy(2),
      },
      /readback mismatch/,
    ],
    [
      {
        versions: [copy(2), release(1)],
        answer: (id) =>
          id === vid(1) ? release(1) : { ...copy(2), number: '2' },
      },
      /has no number/,
    ],
  ];
  for (const [options, reason] of refusals)
    await assert.rejects(
      () =>
        pinWorldsRelease({
          env,
          fetcher: secretProvider(options).fetcher,
          compareFetcher: () => assert.fail('no comparison expected'),
        }),
      reason
    );
});

test('records the serving version as the rollback target for a forward release', async () => {
  const { fetcher } = provider({ versions: whole });
  const receipt = await pinWorldsRelease({
    env,
    fetcher,
    compareFetcher: (url) => Response.json(comparisonFor(url, 'behind')),
  });
  assert.deepEqual(receipt, {
    worker: 'tuturuuu-worlds',
    deployment: 'deployment-1',
    rollbackVersion: versionId,
    liveSource: live,
    source,
  });
});

test('refuses an older, divergent or unidentified serving release', async () => {
  for (const status of ['ahead', 'diverged']) {
    const { fetcher } = provider({ versions: whole });
    await assert.rejects(
      () =>
        pinWorldsRelease({
          env,
          fetcher,
          compareFetcher: (url) => Response.json(comparisonFor(url, status)),
        }),
      /downgrade/
    );
  }
  const unstamped = provider({ versions: whole, message: 'manual upload' });
  await assert.rejects(
    () => pinWorldsRelease({ env, fetcher: unstamped.fetcher }),
    /identify/
  );
});

test('refuses a split rollout, another account or a missing credential', async () => {
  const split = provider({
    versions: [
      { version_id: versionId, percentage: 50 },
      { version_id: '99999999-2222-3333-4444-555555555555', percentage: 50 },
    ],
  });
  await assert.rejects(
    () => pinWorldsRelease({ env, fetcher: split.fetcher }),
    /split rollout/
  );
  const { fetcher, calls } = provider({ versions: whole });
  await assert.rejects(
    () =>
      pinWorldsRelease({
        env: { ...env, CLOUDFLARE_ACCOUNT_ID: 'other' },
        fetcher,
      }),
    /Unexpected account/
  );
  await assert.rejects(
    () =>
      pinWorldsRelease({
        env: { ...env, CLOUDFLARE_API_TOKEN: '' },
        fetcher,
      }),
    /credential/
  );
  assert.equal(calls.length, 0);
});

function presenceProvider(answers) {
  const calls = [];
  const fetcher = async (url, init) => {
    calls.push(url);
    assert.equal(init.headers.authorization, 'Bearer fixture-token');
    const [status, body] =
      answers[url.endsWith('/settings') ? 'settings' : 'service'];
    return typeof body === 'string'
      ? new Response(body, { status })
      : Response.json(body, { status });
  };
  return { fetcher, calls };
}

const notFound = (code) => ({ success: false, errors: [{ code }] });

test('reports Worlds absent only on Cloudflare not-found from both reads', async () => {
  const present = presenceProvider({ settings: [200, { success: true }] });
  assert.equal(
    await worldsPresence({ env, fetcher: present.fetcher }),
    'present'
  );
  assert.equal(present.calls.length, 1);
  for (const code of [10007, 10090]) {
    const absent = presenceProvider({
      settings: [404, notFound(10007)],
      service: [404, notFound(code)],
    });
    assert.equal(
      await worldsPresence({ env, fetcher: absent.fetcher }),
      'absent'
    );
    assert.ok(absent.calls[1].endsWith('/workers/services/tuturuuu-worlds'));
  }
});

test('refuses any other answer instead of treating Worlds as absent', async () => {
  for (const answers of [
    { settings: [404, 'not found'] },
    { settings: [404, notFound(10000)] },
    { settings: [404, { success: true }] },
    { settings: [500, notFound(10007)] },
    { settings: [200, { success: false }] },
    { settings: [404, notFound(10007)], service: [200, { success: true }] },
    { settings: [404, notFound(10007)], service: [404, 'gateway'] },
    { settings: [404, notFound(10007)], service: [404, notFound(10000)] },
  ]) {
    const { fetcher } = presenceProvider(answers);
    await assert.rejects(worldsPresence({ env, fetcher }), (error) => {
      assert.doesNotMatch(error.message, /not found|gateway/u);
      return true;
    });
  }
  await assert.rejects(
    worldsPresence({ env: { ...env, CLOUDFLARE_ACCOUNT_ID: 'x' } }),
    /Unexpected account/u
  );
});
