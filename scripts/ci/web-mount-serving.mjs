import assert from 'node:assert/strict';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { verifyMountBindings } from '../active-app-mounts.mjs';
import {
  assertReceiptFields,
  mountAcceptancePayload,
} from './web-mount-receipt.mjs';

export {
  assertReceiptSet,
  MOUNT_ACCEPTANCE_DOMAIN,
  mountAcceptancePayload,
} from './web-mount-receipt.mjs';

const ACCOUNT = 'e8912e2867beecc673d171907bf09649';
const GATEWAY = 'tuturuuu-gateway';
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const WORKER = /^[a-z][a-z0-9-]{0,62}$/u;
export const WEB_ACTIVE_MOUNTS_BINDING = 'TUTURUUU_WEB_ACTIVE_MOUNTS';

/**
 * SHA-256 (base64) of the signed-in acceptance runner's Ed25519 SPKI key.
 * GitHub merges environment and repository variables into one `vars`
 * context, so a job cannot prove which scope supplied
 * VINEXT_MOUNT_ACCEPTANCE_PUBLIC_KEY; this pin binds the key at the exact
 * source SHA instead. Until a reviewed commit pins the minted key, the
 * placeholder refuses every Web mount activation.
 */
export const ACCEPTANCE_KEY_FINGERPRINT = 'UNPINNED';
const FINGERPRINT = /^sha256:[A-Za-z0-9+/]{43}=$/u;

export function acceptanceKeyFingerprint(key) {
  return `sha256:${createHash('sha256')
    .update(key.export({ type: 'spki', format: 'der' }))
    .digest('base64')}`;
}

function pinnedAcceptanceKey(publicKey, fingerprint) {
  assert.match(
    fingerprint ?? '',
    FINGERPRINT,
    'Acceptance key fingerprint is not pinned in source'
  );
  const key = createPublicKey(publicKey);
  assert.equal(
    key.asymmetricKeyType,
    'ed25519',
    'Expected the acceptance Ed25519 key'
  );
  assert.equal(
    acceptanceKeyFingerprint(key),
    fingerprint,
    'Acceptance key does not match the pinned fingerprint'
  );
  return key;
}

export function cloudflareMountRead(token, fetcher = fetch) {
  assert.ok(token?.trim(), 'Missing protected Workers read credential');
  return async (worker, path) => {
    assert.match(worker, WORKER, 'Invalid readback Worker name');
    const response = await fetcher(
      `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/workers/scripts/${worker}/${path}`,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          'Cache-Control': 'no-cache',
        },
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
      }
    );
    assert.ok(response.ok, 'Workers readback failed');
    const envelope = await response.json();
    assert.equal(envelope.success, true, 'Workers readback was unsuccessful');
    return envelope.result;
  };
}

async function servingDeployment(worker, read) {
  const deployments = (await read(worker, 'deployments'))?.deployments;
  assert.ok(
    Array.isArray(deployments) && deployments.length > 0,
    `${worker}: expected one version serving 100%`
  );
  const created = (row) => Date.parse(row?.created_on);
  assert.ok(
    deployments.every((row) => Number.isFinite(created(row))),
    `${worker}: deployment timestamp is invalid`
  );
  // Cloudflare returns deployments newest first, including equal timestamps.
  assert.ok(
    deployments.every(
      (row, index) =>
        index === 0 || created(row) <= created(deployments[index - 1])
    ),
    `${worker}: deployments are not ordered newest first`
  );
  const deployment = deployments[0];
  const versions = deployment?.versions ?? [];
  const serving = versions.filter(({ percentage }) => percentage === 100);
  assert.ok(
    UUID.test(deployment?.id ?? '') &&
      serving.length === 1 &&
      UUID.test(serving[0].version_id ?? '') &&
      versions.every(
        ({ percentage }) => percentage === 0 || percentage === 100
      ),
    `${worker}: expected one version serving 100%`
  );
  return {
    worker,
    deploymentId: deployment.id,
    versionId: serving[0].version_id,
    deployedAt: deployment.created_on,
  };
}

export async function readServingWorker(worker, read) {
  const serving = await servingDeployment(worker, read);
  const version = await read(worker, `versions/${serving.versionId}`);
  assert.equal(
    version?.id,
    serving.versionId,
    `${worker}: version readback mismatch`
  );
  assert.ok(
    Array.isArray(version?.resources?.bindings),
    `${worker}: missing bindings`
  );
  assert.deepEqual(
    await servingDeployment(worker, read),
    serving,
    `${worker}: deployment changed during readback`
  );
  return { serving, version };
}

export async function verifyWebMountActivation({
  app,
  config,
  receipt,
  publicKey,
  read,
  now = Date.now(),
  keyFingerprint = ACCEPTANCE_KEY_FINGERPRINT,
  sourceSha,
  isAncestor,
}) {
  const base = `/${app}`;
  const bindingName = `MOUNT_${app.toUpperCase()}`;
  const expected = config.services?.find(
    ({ binding }) => binding === bindingName
  );
  assert.ok(
    expected && [undefined, 'production'].includes(expected.environment),
    `${base}: missing default production mount service`
  );
  assert.ok(
    receipt && publicKey,
    `${base}: missing signed-in acceptance receipt or verification key`
  );
  const key = pinnedAcceptanceKey(publicKey, keyFingerprint);
  assertReceiptFields(receipt, app, now);
  assert.match(
    sourceSha ?? '',
    /^[a-f0-9]{40}$/u,
    `${base}: the published source SHA is required`
  );
  assert.equal(
    typeof isAncestor,
    'function',
    `${base}: a source ancestry check is required`
  );
  const [gateway, satellite] = await Promise.all([
    readServingWorker(GATEWAY, read),
    readServingWorker(expected.service, read),
  ]);
  verifyMountBindings(config, gateway.version, base);

  assert.equal(receipt.app, app, 'Acceptance receipt names another app');
  assert.equal(receipt.callback, `https://tuturuuu.com${base}/verify-token`);
  for (const [name, { serving }] of Object.entries({ gateway, satellite })) {
    assert.deepEqual(
      receipt[name],
      {
        worker: serving.worker,
        deploymentId: serving.deploymentId,
        versionId: serving.versionId,
      },
      `${app}: acceptance receipt names a different serving ${name} deployment or version`
    );
  }
  const started = Date.parse(receipt.qaStartedAt);
  const accepted = Date.parse(receipt.verifiedAt);
  assert.ok(
    started <= accepted &&
      accepted <= now &&
      started >= Date.parse(gateway.serving.deployedAt) &&
      started >= Date.parse(satellite.serving.deployedAt),
    `${base}: acceptance receipt is stale`
  );
  assert.ok(
    verify(
      null,
      mountAcceptancePayload(receipt),
      key,
      Buffer.from(receipt.signature, 'base64')
    ),
    `${base}: acceptance signature did not verify`
  );
  assert.equal(
    await isAncestor(receipt.gitSha, sourceSha),
    true,
    `${base}: receipt source is not an ancestor of the published source`
  );
}
