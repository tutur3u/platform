// The release behind a wave-1 serving version that GH-446 secret writes made.
//
// A secret write serves a copy of its parent upload with no source message,
// so the receipt and owner-baseline proofs, which fingerprint the serving
// version id, refused it. This finds the pipeline upload behind such a
// version through the bounded walk in gh446-secret-chain.mjs (Desk e E229,
// on E225i(b) terms), from the inventory preflight already read: no new
// Cloudflare reads. Every app goes through the same path; only the switches
// in SWITCH_SECRET_NAMES belong to one app.
//
// Module equality is the per-step script etag, Cloudflare's content hash:
// module bytes are not re-read here (about 17 MB a version for Finance, and
// preflight has no module-read bound). The serving version stays the
// rollback and restore target; only the fingerprint check uses the release.
import { isDeepStrictEqual } from 'node:util';
import {
  isSecretWrite,
  SECRET_CHAIN_CAP,
  SECRET_CHAIN_CHECKS,
  walkSecretChain,
} from './gh446-secret-chain.mjs';
import { canonicalDeploymentId } from './wave1-production-deployments.mjs';
import {
  annotatedSourceSha,
  servingVersionId,
} from './wave1-production-supersede.mjs';

/**
 * On/off switches of one app, kept as a secret on its live Worker so that they
 * change without a build and stay through releases. A step may set or remove
 * them, for that app only:
 * - ENABLE_FINANCE_INSTRUMENTS turns on certificates of deposit in Finance.
 */
export const SWITCH_SECRET_NAMES = Object.freeze({
  finance: Object.freeze(['ENABLE_FINANCE_INSTRUMENTS']),
});

const DIGEST = /^[a-f0-9]{64}$/u;
const CHECKS = new Map(SECRET_CHAIN_CHECKS);
const same = (a, b) =>
  typeof a === 'string' &&
  typeof b === 'string' &&
  canonicalDeploymentId(a) === canonicalDeploymentId(b);

/** A wave-1 pipeline upload: a full source SHA message and a seal digest. */
function pipelineUpload(version) {
  return (
    !isSecretWrite(version) &&
    annotatedSourceSha(version) !== null &&
    DIGEST.test(version.annotations?.['workers/tag'] ?? '')
  );
}

/**
 * The serving version's annotated source SHA, as before, and, only when it
 * has none and a secret write made it, the walked release behind it:
 * `{ servingId, releaseId, sha }`. A refused walk adds nothing and leaves
 * the existing receipt and owner-baseline proofs to decide, as before; only
 * its fixed check name is logged, never a value.
 */
export async function servingProof({
  app,
  rollback,
  versionItems,
  observedVersions,
}) {
  const servingId = servingVersionId(rollback);
  const find = (id) => observedVersions.find((version) => same(version.id, id));
  const serving = servingId ? find(servingId) : undefined;
  const servingSourceSha = annotatedSourceSha(serving);
  if (servingSourceSha !== null || !isSecretWrite(serving))
    return { servingSourceSha };
  const index = versionItems.findIndex(({ id }) => same(id, servingId));
  let release;
  try {
    ({ release } = await walkSecretChain({
      head: serving,
      listing: {
        items:
          index < 0
            ? []
            : versionItems.slice(index, index + SECRET_CHAIN_CAP + 1),
      },
      readVersion: async (id) => find(id),
      isRelease: pipelineUpload,
      moduleDigests: async (id) => ({
        etag: find(id)?.resources?.script?.etag,
      }),
      switchNames: Object.hasOwn(SWITCH_SECRET_NAMES, app ?? '')
        ? SWITCH_SECRET_NAMES[app]
        : [],
    }));
  } catch (error) {
    console.error(
      `Secret-write baseline not admitted: ${CHECKS.get(error?.message) ?? 'secret-baseline-refused'}`
    );
    return { servingSourceSha };
  }
  return {
    servingSourceSha,
    secretRelease: Object.freeze({
      servingId: serving.id,
      releaseId: release.id,
      sha: annotatedSourceSha(release),
    }),
  };
}

/**
 * The walked release when `rollback` serves exactly its serving version at
 * 100%, else undefined: a release proves nothing about another rollout.
 */
export function secretReleaseFor(secretRelease, rollback) {
  const id = servingVersionId(rollback);
  return secretRelease &&
    rollback.versions.length === 1 &&
    same(id, secretRelease.servingId) &&
    typeof secretRelease.releaseId === 'string' &&
    /^[a-f0-9]{40}$/u.test(secretRelease.sha ?? '') &&
    isDeepStrictEqual(Object.keys(secretRelease).sort(), [
      'releaseId',
      'servingId',
      'sha',
    ])
    ? secretRelease
    : undefined;
}
