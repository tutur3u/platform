// Shared fixture for the web-mount acceptance tests: a v2 receipt, a signer
// that mirrors the Worker's payload, and a live Workers readback.
import { sign } from 'node:crypto';
import {
  MOUNT_ACCEPTANCE_DOMAIN,
  mountAcceptancePayload,
} from './web-mount-receipt.mjs';

export const uuid = (n) => `0000000${n}-0000-4000-8000-000000000000`;
export const identity = (worker, deployment, version) => ({
  worker,
  deploymentId: uuid(deployment),
  versionId: uuid(version),
});
export const SOURCE_SHA = 'c'.repeat(40);
export const RECEIPT_SHA = 'a'.repeat(40);
export const NOW = Date.parse('2026-12-01T10:10:00Z');
export const DEPLOYED = '2026-12-01T10:00:00Z';

export function receiptFor({
  app = 'drive',
  gateway,
  satellite,
  ...overrides
}) {
  return {
    format: MOUNT_ACCEPTANCE_DOMAIN,
    app,
    callback: `https://tuturuuu.com/${app}/verify-token`,
    gateway,
    satellite,
    gitSha: RECEIPT_SHA,
    qaRunId: 'qa-run-000001',
    qaEvidenceSha256: 'b'.repeat(64),
    qaStartedAt: '2026-12-01T10:00:30.000Z',
    verifiedAt: '2026-12-01T10:01:00.000Z',
    expiresAt: '2026-12-01T11:01:00.000Z',
    nonce: 'AAAAAAAAAAAAAAAAAAAAAA',
    ...overrides,
  };
}

/** Signs `content` exactly as the Worker does and attaches the signature. */
export function signReceipt(
  content,
  privateKey,
  payload = mountAcceptancePayload
) {
  const { signature: _ignored, ...unsigned } = content;
  return {
    ...unsigned,
    signature: sign(null, payload(unsigned), privateKey).toString('base64'),
  };
}

export const ancestry = Object.freeze({
  sourceSha: SOURCE_SHA,
  isAncestor: async (ancestor, descendant) =>
    ancestor === RECEIPT_SHA && descendant === SOURCE_SHA,
});
