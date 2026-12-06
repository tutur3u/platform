// Every binding of the v2 acceptance receipt is checked by the verifier, and
// every binding is part of the signed payload: a signer that drops one is
// refused, and a receipt edited in one field is refused.
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import test from 'node:test';
import { githubAncestry, readMountEvidence } from './web-mount-publication.mjs';
import {
  assertReceiptSet,
  MOUNT_ACCEPTANCE_DOMAIN,
  mountAcceptancePayload,
  acceptanceKeyFingerprint,
  verifyWebMountActivation,
} from './web-mount-serving.mjs';
import {
  ancestry,
  DEPLOYED,
  identity,
  NOW,
  receiptFor,
  RECEIPT_SHA,
  signReceipt,
  SOURCE_SHA,
  uuid,
} from './web-mount-test-fixture.mjs';

const keys = generateKeyPairSync('ed25519');
const publicKey = keys.publicKey.export({ type: 'spki', format: 'pem' });
const keyFingerprint = acceptanceKeyFingerprint(keys.publicKey);
const paths = '/drive,/drive/*';
const config = {
  vars: { GATEWAY_MOUNTED_PATHS: paths },
  services: [{ binding: 'MOUNT_DRIVE', service: 'tuturuuu-drive' }],
};

function live({ gateway, satellite }, deployedAt = {}) {
  const workers = {
    [gateway.worker]: {
      served: gateway,
      bindings: [
        { type: 'plain_text', name: 'GATEWAY_MOUNTED_PATHS', text: paths },
        { type: 'service', name: 'MOUNT_DRIVE', service: satellite.worker },
      ],
    },
    [satellite.worker]: { served: satellite, bindings: [] },
  };
  return async (worker, path) => {
    const { served, bindings } = workers[worker];
    if (path === 'deployments') {
      return {
        deployments: [
          {
            id: served.deploymentId,
            created_on: deployedAt[worker] ?? DEPLOYED,
            versions: [{ version_id: served.versionId, percentage: 100 }],
          },
        ],
      };
    }
    return { id: served.versionId, resources: { bindings } };
  };
}

const gateway = identity('tuturuuu-gateway', 1, 2);
const satellite = identity('tuturuuu-drive', 3, 4);
const genuine = () => receiptFor({ gateway, satellite });

function check(
  receipt,
  served = { gateway, satellite },
  extra = {},
  deployedAt = {}
) {
  return verifyWebMountActivation({
    app: 'drive',
    config,
    receipt,
    publicKey,
    keyFingerprint,
    read: live(served, deployedAt),
    now: NOW,
    ...ancestry,
    ...extra,
  });
}
const signed = (fields = {}, payload) =>
  signReceipt({ ...genuine(), ...fields }, keys.privateKey, payload);

test('a genuine v3 receipt is accepted', async () => {
  await check(signed());
});

// Binding by binding: the verifier refuses a receipt that disagrees with the
// live deployments, the allowlist, the clock or the format, even when it is
// correctly signed.
const REFUSALS = [
  ['app', { app: 'chat' }, /another app|filed|callback/u],
  [
    'callback',
    { callback: 'https://tuturuuu.com/chat/verify-token' },
    /callback|verify-token/u,
  ],
  [
    'gateway worker',
    { gateway: { ...gateway, worker: 'tuturuuu-other' } },
    /different serving gateway/u,
  ],
  [
    'gateway deployment',
    { gateway: { ...gateway, deploymentId: uuid(7) } },
    /different serving gateway/u,
  ],
  [
    'gateway version',
    { gateway: { ...gateway, versionId: uuid(7) } },
    /different serving gateway/u,
  ],
  [
    'satellite worker',
    { satellite: { ...satellite, worker: 'tuturuuu-other' } },
    /different serving satellite/u,
  ],
  [
    'satellite deployment',
    { satellite: { ...satellite, deploymentId: uuid(7) } },
    /different serving satellite/u,
  ],
  [
    'satellite version',
    { satellite: { ...satellite, versionId: uuid(7) } },
    /different serving satellite/u,
  ],
  ['git SHA format', { gitSha: 'abc' }, /git SHA/u],
  ['QA run id format', { qaRunId: 'short' }, /QA run id/u],
  [
    'QA evidence digest',
    { qaEvidenceSha256: 'b'.repeat(63) },
    /evidence digest/u,
  ],
  ['nonce format', { nonce: 'short' }, /nonce/u],
  [
    'verifiedAt in the future',
    {
      verifiedAt: '2026-12-01T10:20:00.000Z',
      expiresAt: '2026-12-01T11:20:00.000Z',
    },
    /stale|expired/u,
  ],
  [
    'verifiedAt before the deployment',
    {
      qaStartedAt: '2026-12-01T09:58:30.000Z',
      verifiedAt: '2026-12-01T09:59:00.000Z',
      expiresAt: '2026-12-01T10:59:00.000Z',
    },
    /stale/u,
  ],
  [
    'qaStartedAt before the deployment even when verifiedAt is after',
    {
      qaStartedAt: '2026-12-01T09:59:30.000Z',
      verifiedAt: '2026-12-01T10:01:00.000Z',
      expiresAt: '2026-12-01T11:01:00.000Z',
    },
    /stale/u,
  ],
  [
    'qaStartedAt after verifiedAt',
    {
      qaStartedAt: '2026-12-01T10:02:00.000Z',
      verifiedAt: '2026-12-01T10:01:00.000Z',
    },
    /QA pass window/u,
  ],
  [
    'qaStartedAt format',
    { qaStartedAt: '2026-12-01 10:00:30' },
    /qaStartedAt/u,
  ],
  ['verifiedAt format', { verifiedAt: '2026-12-01 10:01:00' }, /verifiedAt/u],
  ['expired', { expiresAt: '2026-12-01T10:09:59.000Z' }, /expired/u],
  [
    'lifetime over one hour',
    { expiresAt: '2026-12-01T11:01:00.001Z' },
    /one hour/u,
  ],
  [
    'expiry before verification',
    { expiresAt: '2026-12-01T10:00:00.000Z' },
    /one hour|expired/u,
  ],
  [
    'format /v1',
    { format: 'tuturuuu.web-mount.signed-in-acceptance/v1' },
    /retired/u,
  ],
  [
    'format /v2',
    { format: 'tuturuuu.web-mount.signed-in-acceptance/v2' },
    /retired/u,
  ],
  ['unknown format', { format: 'other/v9' }, /unsupported/u],
];
for (const [name, change, pattern] of REFUSALS) {
  test(`refuses a correctly signed receipt with a bad ${name}`, async () => {
    await assert.rejects(check(signed(change)), pattern);
  });
}

test('refuses a receipt older than either live deployment, whichever is newer', async () => {
  const receipt = signed();
  await assert.rejects(
    check(
      receipt,
      undefined,
      {},
      { 'tuturuuu-gateway': '2026-12-01T10:00:45Z' }
    ),
    /stale/u
  );
  await assert.rejects(
    check(receipt, undefined, {}, { 'tuturuuu-drive': '2026-12-01T10:00:45Z' }),
    /stale/u
  );
  await check(
    receipt,
    undefined,
    {},
    {
      'tuturuuu-gateway': '2026-12-01T10:00:30Z',
      'tuturuuu-drive': '2026-12-01T10:00:30Z',
    }
  );
});

test('refuses an unsigned, mis-signed or foreign-key receipt', async () => {
  await assert.rejects(
    check({ ...signed(), signature: undefined }),
    /signature/u
  );
  await assert.rejects(
    check({ ...signed(), signature: `${'A'.repeat(86)}==` }),
    /did not verify/u
  );
  const other = generateKeyPairSync('ed25519');
  await assert.rejects(
    check(signReceipt(genuine(), other.privateKey)),
    /did not verify/u
  );
});

test('refuses a receipt with unexpected or missing fields', async () => {
  await assert.rejects(
    check({ ...signed(), extra: 'x' }),
    /unexpected or missing/u
  );
  const { nonce: _nonce, ...without } = signed();
  await assert.rejects(check(without), /unexpected or missing/u);
});

test('refuses a source that is not an ancestor of the published source', async () => {
  await assert.rejects(
    check(signed({ gitSha: 'd'.repeat(40) })),
    /not an ancestor/u
  );
  await assert.rejects(
    check(signed(), undefined, { sourceSha: 'e'.repeat(40) }),
    /not an ancestor/u
  );
});

test('refuses to run without the published SHA or an ancestry check', async () => {
  await assert.rejects(
    check(signed(), undefined, { sourceSha: undefined }),
    /source SHA is required/u
  );
  await assert.rejects(
    check(signed(), undefined, { isAncestor: undefined }),
    /ancestry check is required/u
  );
});

// Edited-after-signing: the live state is moved to match the edit, so only
// the signature can refuse it.
const EDITS = [
  [
    'gateway deployment',
    { gateway: { ...gateway, deploymentId: uuid(7) } },
    { gateway: { ...gateway, deploymentId: uuid(7) }, satellite },
  ],
  [
    'gateway version',
    { gateway: { ...gateway, versionId: uuid(7) } },
    { gateway: { ...gateway, versionId: uuid(7) }, satellite },
  ],
  [
    'satellite deployment',
    { satellite: { ...satellite, deploymentId: uuid(7) } },
    { gateway, satellite: { ...satellite, deploymentId: uuid(7) } },
  ],
  [
    'satellite version',
    { satellite: { ...satellite, versionId: uuid(7) } },
    { gateway, satellite: { ...satellite, versionId: uuid(7) } },
  ],
  ['QA run id', { qaRunId: 'qa-run-000002' }],
  ['QA evidence digest', { qaEvidenceSha256: 'f'.repeat(64) }],
  ['qaStartedAt', { qaStartedAt: '2026-12-01T10:00:45.000Z' }],
  ['verifiedAt', { verifiedAt: '2026-12-01T10:02:00.000Z' }],
  ['expiresAt', { expiresAt: '2026-12-01T11:00:00.000Z' }],
  ['nonce', { nonce: 'BBBBBBBBBBBBBBBBBBBBBB' }],
];
for (const [name, edit, served] of EDITS) {
  test(`a receipt edited after signing is refused: ${name}`, async () => {
    const original = signed();
    await assert.rejects(
      check({ ...original, ...edit }, served ?? { gateway, satellite }),
      /did not verify/u
    );
  });
}
test('a receipt edited after signing is refused: git SHA', async () => {
  await assert.rejects(
    check({ ...signed(), gitSha: 'd'.repeat(40) }, undefined, {
      isAncestor: async () => true,
    }),
    /did not verify/u
  );
});

// A signer that leaves one binding out of the signed array produces a
// signature that the verifier does not accept.
const PAYLOAD_FIELDS = [
  'domain',
  'app',
  'callback',
  'gateway worker',
  'gateway deployment',
  'gateway version',
  'satellite worker',
  'satellite deployment',
  'satellite version',
  'git SHA',
  'QA run id',
  'QA evidence digest',
  'qaStartedAt',
  'verifiedAt',
  'expiresAt',
  'nonce',
];
test('the payload binds exactly the sixteen fields', () => {
  const array = JSON.parse(mountAcceptancePayload(genuine()));
  assert.equal(array.length, PAYLOAD_FIELDS.length);
  assert.equal(array[0], MOUNT_ACCEPTANCE_DOMAIN);
});
PAYLOAD_FIELDS.forEach((name, index) => {
  test(`mutant signer without ${name} in the payload is refused`, async () => {
    const mutant = (receipt) => {
      const array = JSON.parse(mountAcceptancePayload(receipt));
      array.splice(index, 1);
      return Buffer.from(JSON.stringify(array));
    };
    await assert.rejects(check(signed({}, mutant)), /did not verify/u);
  });
});

test('refuses a v1 receipt signed over the retired v1 payload', async () => {
  const v1 = {
    app: 'drive',
    callback: 'https://tuturuuu.com/drive/verify-token',
    gateway,
    satellite,
    verifiedAt: '2026-12-01T10:01:00Z',
  };
  const payload = Buffer.from(
    JSON.stringify([
      'tuturuuu.web-mount.signed-in-acceptance/v1',
      v1.app,
      v1.callback,
      gateway.worker,
      gateway.deploymentId,
      gateway.versionId,
      satellite.worker,
      satellite.deploymentId,
      satellite.versionId,
      v1.verifiedAt,
    ])
  );
  const { sign } = await import('node:crypto');
  const receipt = {
    ...v1,
    signature: sign(null, payload, keys.privateKey).toString('base64'),
  };
  await assert.rejects(check(receipt), /unsupported|unexpected|retired/u);
  await assert.rejects(
    check({ ...receipt, format: 'tuturuuu.web-mount.signed-in-acceptance/v1' }),
    /retired/u
  );
});

test('the receipts set refuses a repeated nonce, a repeated run id and a misfiled app', () => {
  const a = signed();
  const b = signReceipt(
    receiptFor({
      app: 'chat',
      gateway,
      satellite,
      qaRunId: 'qa-run-000002',
      nonce: 'CCCCCCCCCCCCCCCCCCCCCC',
    }),
    keys.privateKey
  );
  assertReceiptSet({ drive: a, chat: b });
  assert.throws(
    () => assertReceiptSet({ drive: a, chat: { ...b, nonce: a.nonce } }),
    /nonce repeats/u
  );
  assert.throws(
    () => assertReceiptSet({ drive: a, chat: { ...b, qaRunId: a.qaRunId } }),
    /run id repeats/u
  );
  assert.throws(
    () => assertReceiptSet({ chat: a }),
    /filed under another app/u
  );
  assert.throws(() => assertReceiptSet([a]), /keyed by app/u);
  assert.throws(() => assertReceiptSet(null), /keyed by app/u);
});

test('the hosted publisher refuses a receipts set with a repeat before any read', () => {
  const a = signed();
  const env = {
    VINEXT_MOUNT_READ_TOKEN: 'token-token-token',
    VINEXT_MOUNT_ACCEPTANCE_PUBLIC_KEY: publicKey,
    VINEXT_MOUNT_ACCEPTANCE_RECEIPTS: JSON.stringify({
      drive: a,
      chat: { ...a, app: 'chat' },
    }),
  };
  assert.throws(
    () => readMountEvidence(config, env, { sha: SOURCE_SHA }),
    /repeats/u
  );
});

test('GitHub ancestry accepts ahead or identical and refuses behind or diverged', async () => {
  const seen = [];
  const answer = (status) =>
    githubAncestry((args) => {
      seen.push(args);
      return { status };
    });
  assert.equal(await answer('ahead')(RECEIPT_SHA, SOURCE_SHA), true);
  assert.equal(await answer('identical')(RECEIPT_SHA, SOURCE_SHA), true);
  assert.equal(await answer('behind')(RECEIPT_SHA, SOURCE_SHA), false);
  assert.equal(await answer('diverged')(RECEIPT_SHA, SOURCE_SHA), false);
  assert.deepEqual(seen[0], [
    'api',
    `repos/tutur3u/platform/compare/${RECEIPT_SHA}...${SOURCE_SHA}`,
  ]);
  await assert.rejects(answer('ahead')('main', SOURCE_SHA));
});
