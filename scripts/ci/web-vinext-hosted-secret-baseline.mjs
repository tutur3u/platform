import { isDeepStrictEqual } from 'node:util';
import {
  isSecretWrite,
  SECRET_CHAIN_LISTING,
  walkSecretChain,
} from './gh446-secret-chain.mjs';
import {
  MESSAGE,
  previousSha,
  TAG,
  TRIGGER,
} from './web-vinext-hosted-candidate.mjs';
import { versionModuleDigests } from './web-vinext-hosted-accept.mjs';

/**
 * Names a secret write may add on one family's Worker only, never remove.
 * api-core answers the customer-domain Worker, which proves itself with
 * WORKSPACE_DOMAINS_EDGE_SECRET.
 */
const FAMILY_ADDED_SECRET_NAMES = Object.freeze({
  'api-core': Object.freeze(['WORKSPACE_DOMAINS_EDGE_SECRET']),
});

/** A version this family's pipeline uploaded: its three annotations only. */
function pipelineUpload(target, version) {
  const annotations = version.annotations ?? {};
  return (
    isDeepStrictEqual(Object.keys(annotations).sort(), [
      MESSAGE,
      TAG,
      TRIGGER,
    ]) &&
    annotations[TRIGGER] === 'version_upload' &&
    /^[0-9a-f]{64}$/u.test(annotations[TAG] ?? '') &&
    typeof previousSha(target, version) === 'string'
  );
}

/**
 * The build SHA the serving version `current` serves. The pipeline identity
 * check runs first, unchanged. Only when it refuses and `current` is a secret
 * write does the GH-446 walk (gh446-secret-chain.mjs) look for the pipeline
 * upload it was written from. The caller keeps `current`, the serving
 * version, as the baseline and rollback target, never the upload.
 */
export async function baselineSha(target, current, reads) {
  try {
    return previousSha(target, current);
  } catch (error) {
    if (!isSecretWrite(current)) throw error;
  }
  const { release } = await walkSecretChain({
    head: current,
    listing: await reads.recent(SECRET_CHAIN_LISTING),
    readVersion: reads.readVersion,
    isRelease: (version) => pipelineUpload(target, version),
    moduleDigests: async (id) =>
      versionModuleDigests(await reads.readModules(id), id),
    addedNames: Object.hasOwn(FAMILY_ADDED_SECRET_NAMES, target.family)
      ? FAMILY_ADDED_SECRET_NAMES[target.family]
      : [],
  });
  return previousSha(target, release);
}
