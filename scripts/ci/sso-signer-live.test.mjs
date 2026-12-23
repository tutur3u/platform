import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertCurrent,
  assertNotOlder,
  assertPublished,
  describeSigner,
  readLiveSigner,
} from './sso-signer-live.mjs';
import { certificate, signingVariables } from './sso-signer-output.fixture.mjs';
import { SIGNER_TEXT } from './sso-signer-output-validation.mjs';
import { certificateFingerprint } from './sso-trusted-certificates.mjs';

const LIVE = 'a'.repeat(40);
const NEXT = 'b'.repeat(40);
const pem = certificate();
const env = { ...signingVariables(pem), SOURCE_SHA: LIVE };

const release = (id, number, message = LIVE, etag = 'code') => ({
  id,
  number,
  annotations: {
    'workers/message': message,
    'workers/triggered_by': 'upload',
  },
  resources: {
    script: { etag },
    bindings: [
      ...SIGNER_TEXT.map((name) => ({
        name,
        type: 'plain_text',
        text: env[name] ?? '',
      })),
      { name: 'SSO_SIGNER_REQUEST_KEY', type: 'secret_text' },
    ],
  },
});
const secretWrite = (id, number) => ({
  ...release(id, number),
  annotations: { 'workers/triggered_by': 'secret' },
});

/** Cloudflare with these versions, newest first; the first one serves. */
function cloudflare(versions, edit = () => {}) {
  const state = {
    traffic: [{ version_id: versions[0]?.id, percentage: 100 }],
    failure: undefined,
  };
  edit(state);
  return async (url, { headers }) => {
    assert.equal(headers.authorization, 'Bearer token');
    const resource = url.split('/tuturuuu-sso-signer/')[1];
    const answer = (status, body) => ({
      ok: status === 200,
      status,
      json: async () => body,
    });
    if (state.failure) return answer(...state.failure);
    const result =
      resource === 'deployments'
        ? { deployments: [{ id: 'deployment', versions: state.traffic }] }
        : resource.startsWith('versions?')
          ? { items: versions.map(({ id, number }) => ({ id, number })) }
          : versions.find(({ id }) => resource === `versions/${id}`);
    return answer(200, { success: true, result });
  };
}
const read = (...args) => readLiveSigner('token', cloudflare(...args));

test('the live signer is read with its commit and public values', async () => {
  const live = await read([release('v1', 1)]);
  assert.equal(live.versionId, 'v1');
  assertPublished(live, env);
  const text = describeSigner(live);
  for (const part of [LIVE, 'v1', 'example.test', certificateFingerprint(pem)])
    assert.ok(text.includes(part), part);
  assert.doesNotMatch(text, /REQUEST_KEY|BEGIN CERTIFICATE/u);
});

test('a version made by a secret write takes the commit of its release', async () => {
  const live = await read([
    secretWrite('v4', 4),
    secretWrite('v3', 3),
    release('v2', 2),
    release('v1', 1, NEXT),
  ]);
  assert.equal(live.versionId, 'v4');
  assert.equal(live.source, LIVE);
  await assert.rejects(read([release('v1', 1, 'by hand')]), /names no commit/u);
  for (const versions of [
    [secretWrite('v1', 1)],
    // A version between them is missing, or the code before it is other code.
    [secretWrite('v3', 3), release('v1', 1)],
    [secretWrite('v2', 2), release('v1', 1, NEXT, 'other code')],
  ])
    await assert.rejects(read(versions), /does not follow its release/u);
  await assert.rejects(
    read([
      ...Array.from({ length: 9 }, (_, i) => secretWrite(`v${10 - i}`, 10 - i)),
      release('v1', 1),
    ]),
    /names no commit/u
  );
});

test('only a missing Worker counts as a first publish', async () => {
  const missing = [404, { success: false, errors: [{ code: 10007 }] }];
  assert.equal(await read([], (state) => (state.failure = missing)), null);
  assertNotOlder(null, NEXT);
  for (const failure of [
    [403, { success: false, errors: [{ code: 10000 }] }],
    [404, { success: false, errors: [{ code: 7003 }] }],
    [500, {}],
  ])
    await assert.rejects(
      read([], (state) => (state.failure = failure)),
      /refused a read/u
    );
  await assert.rejects(
    read([release('v1', 1)], (state) => {
      state.traffic = [
        { version_id: 'v1', percentage: 50 },
        { version_id: 'v0', percentage: 50 },
      ];
    }),
    /split rollout/u
  );
});

test('a commit older than the live signer is refused', () => {
  const compare = (edit) => () => ({
    status: 'ahead',
    ahead_by: 1,
    behind_by: 0,
    total_commits: 1,
    base_commit: { sha: LIVE },
    merge_base_commit: { sha: LIVE },
    commits: [],
    ...edit,
  });
  const live = { source: LIVE };
  assertNotOlder(live, LIVE, () => assert.fail('no comparison is needed'));
  assertNotOlder(live, NEXT, compare());
  assert.throws(
    () =>
      assertNotOlder(
        live,
        NEXT,
        compare({
          status: 'behind',
          ahead_by: 0,
          behind_by: 1,
          total_commits: 0,
        })
      ),
    /older than the live signer/u
  );
});

test('a start needs the live commit itself', () => {
  assertCurrent({ source: LIVE }, LIVE);
  for (const live of [{ source: NEXT }, null])
    assert.throws(() => assertCurrent(live, LIVE), /not this commit/u);
  assert.throws(() => assertCurrent(null, undefined), /not a full commit/u);
});

test('another commit or value than the published one is refused', async () => {
  const live = await read([release('v1', 1)]);
  assert.throws(
    () => assertPublished(live, { ...env, SOURCE_SHA: NEXT }),
    /not this commit/u
  );
  for (const name of SIGNER_TEXT)
    assert.throws(
      () => assertPublished(live, { ...env, [name]: 'changed-value' }),
      (error) =>
        error.message.includes(name) && !error.message.includes('changed-value')
    );
});
