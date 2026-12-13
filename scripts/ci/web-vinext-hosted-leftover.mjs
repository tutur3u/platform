import assert from 'node:assert/strict';
import {
  assertRollbackSecretSource,
  MESSAGE,
  SECRET_SOURCE,
  TAG,
} from './web-vinext-hosted-candidate.mjs';

const UPLOAD_PHASES = new Set(['uploading', 'uploaded']);
const WRITE_FIELDS = [
  'stageDeployment',
  'promoteDeployment',
  'rollbackDeployment',
  'verifiedAt',
];

/** Both versions name the same non-empty Cloudflare uploader. */
export function sameUploader(version, serving) {
  const author = version.metadata?.author_id;
  return (
    typeof author === 'string' &&
    author !== '' &&
    author === serving.metadata?.author_id
  );
}

/**
 * A run that stops while uploading leaves its candidates as inactive latest
 * versions with no stage or rollback deployment. The run's own receipt is the
 * provenance: it names the serving version and deployment the upload read,
 * and the candidate it uploaded. When the upload response was lost, the
 * candidate is identified by its seal tag, build message, upload time and an
 * uploader identical to the serving version's.
 */
export function matchesUploadReceipt({
  family,
  current,
  projected,
  history,
  receipt,
}) {
  const leg = receipt?.families?.[family];
  const created = Date.parse(projected.metadata?.created_on);
  const started = Date.parse(receipt?.startedAt);
  const finished = Date.parse(receipt?.finishedAt);
  return Boolean(
    receipt?.failed === true &&
    typeof receipt.startedAt === 'string' &&
    typeof receipt.finishedAt === 'string' &&
    !receipt.verifiedAt &&
    leg &&
    UPLOAD_PHASES.has(leg.status) &&
    WRITE_FIELDS.every((field) => !Object.hasOwn(leg, field)) &&
    leg.preimage?.version === current.id &&
    leg.preimage?.deployment === history[0]?.id &&
    (Object.hasOwn(leg, 'candidateVersion')
      ? leg.candidateVersion === projected.id
      : leg.status === 'uploading' && sameUploader(projected, current)) &&
    projected.annotations?.[TAG] === leg.sealSha256 &&
    projected.annotations?.[MESSAGE] === `vinext ${family} ${receipt.sha}` &&
    started <= created &&
    created <= finished
  );
}

export function provesUploadLeftover(input) {
  const { current, projected, recent } = input;
  return (
    matchesUploadReceipt(input) &&
    projected.number === current.number + 1 &&
    JSON.stringify(recent?.items?.map(({ id }) => id)) ===
      JSON.stringify([projected.id, current.id])
  );
}

/**
 * Establishes where the inactive latest version's secrets came from: a
 * recorded stage and rollback, or an upload-only stop proven by its receipt.
 */
export async function assertSecretSource(input, loadReceipts) {
  try {
    assertRollbackSecretSource(input);
    return;
  } catch (error) {
    if (!loadReceipts) throw error;
  }
  const receipts = await loadReceipts();
  assert.ok(
    receipts.some((receipt) => provesUploadLeftover({ ...input, receipt })),
    SECRET_SOURCE
  );
}
