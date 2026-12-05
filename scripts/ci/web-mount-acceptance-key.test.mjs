// The acceptance key is bound by a fingerprint pinned in source, so a key
// supplied from the wrong Actions scope cannot authorize a Web mount.
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import test from 'node:test';
import {
  ACCEPTANCE_KEY_FINGERPRINT,
  acceptanceKeyFingerprint,
  mountAcceptancePayload,
  verifyWebMountActivation,
} from './web-mount-serving.mjs';

const uuid = (n) => `0000000${n}-0000-4000-8000-000000000000`;
const identity = (worker, deployment, version) => ({
  worker,
  deploymentId: uuid(deployment),
  versionId: uuid(version),
});
const gateway = identity('tuturuuu-gateway', 1, 2);
const satellite = identity('tuturuuu-drive', 3, 4);
const service = { binding: 'MOUNT_DRIVE', service: satellite.worker };
const paths = '/drive,/drive/*';
const config = { vars: { GATEWAY_MOUNTED_PATHS: paths }, services: [service] };
const bindings = {
  [gateway.worker]: [
    { type: 'plain_text', name: 'GATEWAY_MOUNTED_PATHS', text: paths },
    { type: 'service', name: service.binding, service: service.service },
  ],
  [satellite.worker]: [],
};
const served = { gateway, satellite };

function reader() {
  const calls = [];
  const read = async (worker, path) => {
    calls.push(`${worker}/${path}`);
    const own = Object.values(served).find((item) => item.worker === worker);
    if (path === 'deployments')
      return {
        deployments: [
          {
            id: own.deploymentId,
            created_on: '2026-12-01T10:00:00Z',
            versions: [{ version_id: own.versionId, percentage: 100 }],
          },
        ],
      };
    return { id: own.versionId, resources: { bindings: bindings[worker] } };
  };
  return { calls, read };
}

const pem = (keys) => keys.publicKey.export({ type: 'spki', format: 'pem' });
function receiptFrom(keys) {
  const receipt = {
    app: 'drive',
    callback: 'https://tuturuuu.com/drive/verify-token',
    gateway,
    satellite,
    verifiedAt: '2026-12-01T10:01:00Z',
  };
  return {
    ...receipt,
    signature: sign(
      null,
      mountAcceptancePayload(receipt),
      keys.privateKey
    ).toString('base64'),
  };
}

const runner = generateKeyPairSync('ed25519');
const pinned = acceptanceKeyFingerprint(runner.publicKey);
const verify = (keys, keyFingerprint, read) =>
  verifyWebMountActivation({
    app: 'drive',
    config,
    receipt: receiptFrom(keys),
    publicKey: pem(keys),
    read,
    now: Date.parse('2026-12-01T10:10:00Z'),
    ...(keyFingerprint === undefined ? {} : { keyFingerprint }),
  });

test('the pinned runner key verifies a matching signed-in receipt', async () => {
  assert.match(pinned, /^sha256:[A-Za-z0-9+/]{43}=$/u);
  await verify(runner, pinned, reader().read);
});

test('the unpinned source placeholder refuses every activation before reads', async () => {
  assert.equal(ACCEPTANCE_KEY_FINGERPRINT, 'UNPINNED');
  const { calls, read } = reader();
  await assert.rejects(
    verify(runner, undefined, read),
    /not pinned in source/u
  );
  for (const placeholder of ['', 'UNPINNED', 'sha256:', pinned.slice(0, -2)])
    await assert.rejects(verify(runner, placeholder, read), /not pinned/u);
  assert.deepEqual(calls, []);
});

test('a key from another scope fails the pinned fingerprint before reads', async () => {
  // A repository-wide variable holding a different, self-consistent key and
  // receipts it signed: the signature verifies, the fingerprint does not.
  const other = generateKeyPairSync('ed25519');
  const { calls, read } = reader();
  await assert.rejects(
    verify(other, pinned, read),
    /does not match the pinned fingerprint/u
  );
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
  await assert.rejects(
    verifyWebMountActivation({
      app: 'drive',
      config,
      receipt: receiptFrom(runner),
      publicKey: pem(rsa),
      read,
      keyFingerprint: acceptanceKeyFingerprint(rsa.publicKey),
    }),
    /Ed25519/u
  );
  assert.deepEqual(calls, []);
});
