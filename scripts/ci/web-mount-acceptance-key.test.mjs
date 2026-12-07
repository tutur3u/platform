// The acceptance key is bound by a fingerprint pinned in source, so a key
// supplied from the wrong Actions scope cannot authorize a Web mount.
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import test from 'node:test';
import {
  ACCEPTANCE_KEY_FINGERPRINT,
  acceptanceKeyFingerprint,
  verifyWebMountActivation,
} from './web-mount-serving.mjs';
import {
  ancestry,
  identity,
  receiptFor,
  signReceipt,
} from './web-mount-test-fixture.mjs';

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
  return signReceipt(receiptFor({ gateway, satellite }), keys.privateKey);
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
    ...ancestry,
    ...(keyFingerprint === undefined ? {} : { keyFingerprint }),
  });

test('the pinned runner key verifies a matching signed-in receipt', async () => {
  assert.match(pinned, /^sha256:[A-Za-z0-9+/]{43}=$/u);
  await verify(runner, pinned, reader().read);
});

test('the pinned source fingerprint rejects placeholders, prefixes, and foreign keys before reads', async () => {
  assert.equal(
    ACCEPTANCE_KEY_FINGERPRINT,
    'sha256:GAq5nvHAI3yOiWXu9AVYerPWrgZdTWqZkaWwxZ5kEjA='
  );
  assert.match(ACCEPTANCE_KEY_FINGERPRINT, /^sha256:[A-Za-z0-9+/]{43}=$/u);
  const { calls, read } = reader();
  await assert.rejects(
    verify(runner, undefined, read),
    /does not match the pinned fingerprint/u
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
      ...ancestry,
    }),
    /Ed25519/u
  );
  assert.deepEqual(calls, []);
});

test('after a re-pin, receipts signed by the retired key are refused', async () => {
  // Rotation: a new key is minted, its fingerprint replaces the pin, and the
  // old key is deleted. Every receipt the old key signed must stop verifying,
  // whichever public key the caller presents with it.
  const rotated = generateKeyPairSync('ed25519');
  const repinned = acceptanceKeyFingerprint(rotated.publicKey);
  assert.notEqual(repinned, pinned);

  await verify(rotated, repinned, reader().read);

  const oldKeyOldReceipt = reader();
  await assert.rejects(
    verify(runner, repinned, oldKeyOldReceipt.read),
    /does not match the pinned fingerprint/u
  );
  assert.deepEqual(oldKeyOldReceipt.calls, []);

  // The new public key with a receipt the old private key signed: the pin
  // matches, the signature does not.
  const forged = reader();
  await assert.rejects(
    verifyWebMountActivation({
      app: 'drive',
      config,
      receipt: receiptFrom(runner),
      publicKey: pem(rotated),
      read: forged.read,
      now: Date.parse('2026-12-01T10:10:00Z'),
      keyFingerprint: repinned,
      ...ancestry,
    }),
    /did not verify/u
  );
});
