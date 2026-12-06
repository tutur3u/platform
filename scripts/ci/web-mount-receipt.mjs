import assert from 'node:assert/strict';

/**
 * The signed-in acceptance receipt: payload, field formats and set checks.
 * The signer (apps/mount-acceptance-signer/src/receipt.ts) builds the same
 * bytes; the signer's runtime test signs with it and verifies with this
 * module. The payload binds every field below, in this order:
 *
 *   domain, app, callback, gateway worker/deployment/version, satellite
 *   worker/deployment/version, git SHA, QA run id, QA evidence SHA-256,
 *   qaStartedAt, verifiedAt, expiresAt, nonce
 *
 * Changing the payload shape means a new domain version. /v1 and /v2 receipts
 * (no pre-QA capture window binding) are refused outright.
 */
export const MOUNT_ACCEPTANCE_DOMAIN =
  'tuturuuu.web-mount.signed-in-acceptance/v3';
export const RETIRED_MOUNT_ACCEPTANCE_DOMAINS = Object.freeze([
  'tuturuuu.web-mount.signed-in-acceptance/v1',
  'tuturuuu.web-mount.signed-in-acceptance/v2',
]);
/** A receipt expires at most this long after the QA pass it records. */
export const RECEIPT_MAX_LIFETIME_MS = 60 * 60 * 1000;
/** Maximum duration between pre-QA capture and QA completion. */
export const RECEIPT_MAX_QA_DURATION_MS = 60 * 60 * 1000;

const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const WORKER = /^[a-z][a-z0-9-]{0,62}$/u;
const GIT_SHA = /^[a-f0-9]{40}$/u;
const SHA256_HEX = /^[a-f0-9]{64}$/u;
const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,95}$/u;
const NONCE = /^[A-Za-z0-9_-]{22,43}$/u;
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/u;
const SIGNATURE = /^[A-Za-z0-9+/]{86}==$/u;
const RECEIPT_KEYS = Object.freeze([
  'format',
  'app',
  'callback',
  'gateway',
  'satellite',
  'gitSha',
  'qaRunId',
  'qaEvidenceSha256',
  'qaStartedAt',
  'verifiedAt',
  'expiresAt',
  'nonce',
  'signature',
]);

export function mountAcceptancePayload({
  app,
  callback,
  gateway,
  satellite,
  gitSha,
  qaRunId,
  qaEvidenceSha256,
  qaStartedAt,
  verifiedAt,
  expiresAt,
  nonce,
}) {
  return Buffer.from(
    JSON.stringify([
      MOUNT_ACCEPTANCE_DOMAIN,
      app,
      callback,
      gateway.worker,
      gateway.deploymentId,
      gateway.versionId,
      satellite.worker,
      satellite.deploymentId,
      satellite.versionId,
      gitSha,
      qaRunId,
      qaEvidenceSha256,
      qaStartedAt,
      verifiedAt,
      expiresAt,
      nonce,
    ])
  );
}

function assertIdentity(name, identity, app) {
  assert.ok(
    identity && typeof identity === 'object',
    `${app}: receipt ${name} identity is missing`
  );
  assert.match(identity.worker ?? '', WORKER, `${app}: bad ${name} worker`);
  assert.match(
    identity.deploymentId ?? '',
    UUID,
    `${app}: bad ${name} deployment id`
  );
  assert.match(
    identity.versionId ?? '',
    UUID,
    `${app}: bad ${name} version id`
  );
}

/**
 * Shape and lifetime of every receipt field, before any provider read. The
 * live ids, the source ancestry and the signature are checked by the caller.
 */
export function assertReceiptFields(receipt, app, now) {
  assert.ok(receipt && typeof receipt === 'object', `${app}: no receipt`);
  assert.ok(
    !RETIRED_MOUNT_ACCEPTANCE_DOMAINS.includes(receipt.format),
    `${app}: acceptance receipt format ${receipt.format} is retired and refused`
  );
  assert.equal(
    receipt.format,
    MOUNT_ACCEPTANCE_DOMAIN,
    `${app}: unsupported acceptance receipt format`
  );
  assert.deepEqual(
    Object.keys(receipt).sort(),
    [...RECEIPT_KEYS].sort(),
    `${app}: receipt carries unexpected or missing fields`
  );
  assertIdentity('gateway', receipt.gateway, app);
  assertIdentity('satellite', receipt.satellite, app);
  assert.match(receipt.gitSha ?? '', GIT_SHA, `${app}: bad receipt git SHA`);
  assert.match(receipt.qaRunId ?? '', RUN_ID, `${app}: bad QA run id`);
  assert.match(
    receipt.qaEvidenceSha256 ?? '',
    SHA256_HEX,
    `${app}: bad QA evidence digest`
  );
  assert.match(receipt.nonce ?? '', NONCE, `${app}: bad receipt nonce`);
  assert.match(receipt.qaStartedAt ?? '', TIMESTAMP, `${app}: bad qaStartedAt`);
  assert.match(receipt.verifiedAt ?? '', TIMESTAMP, `${app}: bad verifiedAt`);
  assert.match(receipt.expiresAt ?? '', TIMESTAMP, `${app}: bad expiresAt`);
  const started = Date.parse(receipt.qaStartedAt);
  const verified = Date.parse(receipt.verifiedAt);
  const expires = Date.parse(receipt.expiresAt);
  assert.ok(
    Number.isFinite(started) &&
      Number.isFinite(verified) &&
      Number.isFinite(expires),
    `${app}: unparseable receipt timestamps`
  );
  assert.ok(
    started <= verified && verified - started <= RECEIPT_MAX_QA_DURATION_MS,
    `${app}: QA pass window is invalid`
  );
  assert.ok(
    expires > verified && expires - verified <= RECEIPT_MAX_LIFETIME_MS,
    `${app}: receipt lifetime is not within one hour`
  );
  assert.ok(now < expires, `${app}: acceptance receipt expired`);
  assert.match(
    receipt.signature ?? '',
    SIGNATURE,
    `${app}: acceptance signature is malformed`
  );
}

/**
 * The receipts set is one proof per app: the key names the app, and no nonce
 * or QA run id repeats across it, so one QA pass cannot vouch for two apps.
 */
export function assertReceiptSet(receipts) {
  assert.ok(
    receipts && typeof receipts === 'object' && !Array.isArray(receipts),
    'Mount acceptance receipts must be a JSON object keyed by app'
  );
  const nonces = new Set();
  const runs = new Set();
  for (const [app, receipt] of Object.entries(receipts)) {
    assert.equal(
      receipt?.app,
      app,
      `${app}: receipt is filed under another app`
    );
    assert.ok(!nonces.has(receipt.nonce), `${app}: receipt nonce repeats`);
    assert.ok(!runs.has(receipt.qaRunId), `${app}: QA run id repeats`);
    nonces.add(receipt.nonce);
    runs.add(receipt.qaRunId);
  }
}
