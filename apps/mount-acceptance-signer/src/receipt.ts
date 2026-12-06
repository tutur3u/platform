/**
 * The acceptance receipt: its payload, field formats and request schema.
 * `receiptPayload` must stay byte-identical to `mountAcceptancePayload` in
 * scripts/ci/web-mount-serving.mjs; the runtime test signs with this module
 * and verifies with that one. Every field that the Desk requires is part of
 * the signed array, in this order:
 *
 *   domain, app, callback, gateway worker/deployment/version, satellite
 *   worker/deployment/version, git SHA, QA run id, QA evidence SHA-256,
 *   verifiedAt, expiresAt, nonce
 */
import { GATEWAY_WORKER, workerForApp } from './allowlist';

export const RECEIPT_DOMAIN = 'tuturuuu.web-mount.signed-in-acceptance/v2';
export const RECEIPT_LIFETIME_MS = 60 * 60 * 1000;
/** A QA pass is signed within this long after it finished. */
export const MAX_VERIFIED_AGE_MS = 5 * 60 * 1000;
/** The caller's clock may lead this Worker's by at most this long. */
export const MAX_VERIFIED_LEAD_MS = 60 * 1000;

const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const GIT_SHA = /^[a-f0-9]{40}$/u;
const SHA256_HEX = /^[a-f0-9]{64}$/u;
const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,95}$/u;
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/u;

export type Identity = Readonly<{
  worker: string;
  deploymentId: string;
  versionId: string;
}>;

export type ReceiptFields = Readonly<{
  app: string;
  callback: string;
  gateway: Identity;
  satellite: Identity;
  gitSha: string;
  qaRunId: string;
  qaEvidenceSha256: string;
  verifiedAt: string;
  expiresAt: string;
  nonce: string;
}>;

export type SignRequest = Readonly<{
  app: string;
  gateway: Identity;
  satellite: Identity;
  gitSha: string;
  qaRunId: string;
  qaEvidenceSha256: string;
  verifiedAt: string;
}>;

export type RequestError =
  | 'invalid_request'
  | 'unknown_app'
  | 'worker_mismatch'
  | 'verified_stale'
  | 'verified_future';

export function callbackFor(app: string): string {
  return `https://tuturuuu.com/${app}/verify-token`;
}

export function receiptPayload(
  receipt: ReceiptFields
): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(
    JSON.stringify([
      RECEIPT_DOMAIN,
      receipt.app,
      receipt.callback,
      receipt.gateway.worker,
      receipt.gateway.deploymentId,
      receipt.gateway.versionId,
      receipt.satellite.worker,
      receipt.satellite.deploymentId,
      receipt.satellite.versionId,
      receipt.gitSha,
      receipt.qaRunId,
      receipt.qaEvidenceSha256,
      receipt.verifiedAt,
      receipt.expiresAt,
      receipt.nonce,
    ])
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[]) {
  const own = Object.keys(value);
  return own.length === keys.length && keys.every((key) => own.includes(key));
}

function identityOf(value: unknown): Identity | null {
  if (!isRecord(value)) return null;
  if (!exactKeys(value, ['worker', 'deploymentId', 'versionId'])) return null;
  const { worker, deploymentId, versionId } = value;
  if (
    typeof worker !== 'string' ||
    typeof deploymentId !== 'string' ||
    typeof versionId !== 'string' ||
    !UUID.test(deploymentId) ||
    !UUID.test(versionId)
  ) {
    return null;
  }
  return Object.freeze({ worker, deploymentId, versionId });
}

/** Strict, own-key-only validation of the request body. */
export function parseSignRequest(
  value: unknown,
  nowMs: number
): { ok: true; request: SignRequest } | { ok: false; error: RequestError } {
  const invalid = { ok: false, error: 'invalid_request' } as const;
  if (!isRecord(value)) return invalid;
  if (
    !exactKeys(value, [
      'app',
      'gateway',
      'satellite',
      'gitSha',
      'qaRunId',
      'qaEvidenceSha256',
      'verifiedAt',
    ])
  ) {
    return invalid;
  }
  const { app, gitSha, qaRunId, qaEvidenceSha256, verifiedAt } = value;
  if (
    typeof app !== 'string' ||
    typeof gitSha !== 'string' ||
    typeof qaRunId !== 'string' ||
    typeof qaEvidenceSha256 !== 'string' ||
    typeof verifiedAt !== 'string'
  ) {
    return invalid;
  }
  const satelliteWorker = workerForApp(app);
  if (!satelliteWorker) return { ok: false, error: 'unknown_app' };
  const gateway = identityOf(value.gateway);
  const satellite = identityOf(value.satellite);
  if (
    !gateway ||
    !satellite ||
    !GIT_SHA.test(gitSha) ||
    !RUN_ID.test(qaRunId) ||
    !SHA256_HEX.test(qaEvidenceSha256) ||
    !TIMESTAMP.test(verifiedAt)
  ) {
    return invalid;
  }
  if (
    gateway.worker !== GATEWAY_WORKER ||
    satellite.worker !== satelliteWorker
  ) {
    return { ok: false, error: 'worker_mismatch' };
  }
  const verifiedMs = Date.parse(verifiedAt);
  if (!Number.isFinite(verifiedMs)) return invalid;
  if (verifiedMs > nowMs + MAX_VERIFIED_LEAD_MS) {
    return { ok: false, error: 'verified_future' };
  }
  if (verifiedMs < nowMs - MAX_VERIFIED_AGE_MS) {
    return { ok: false, error: 'verified_stale' };
  }
  return {
    ok: true,
    request: Object.freeze({
      app,
      gateway,
      satellite,
      gitSha,
      qaRunId,
      qaEvidenceSha256,
      verifiedAt,
    }),
  };
}
