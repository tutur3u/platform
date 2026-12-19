// The release message behind a serving Worker version that GH-446 secret
// writes made, for the serving-worker origin check.
//
// The origin check reads the serving version's workers/message and requires
// it to name the live build. A secret write copies its parent's code with
// only `workers/triggered_by: secret`, so a version it made has no message
// and the check refused it although the live build is unchanged. This
// admits such a version through the bounded walk in gh446-secret-chain.mjs
// (on Desk e E235 terms) back to a pipeline upload whose message is exactly
// `<app> <live build>`, and returns that upload's message instead. Any other
// trigger or message shape refuses.
//
// A serving version that is not a secret write is answered from the one read
// the check always made, unchanged. Module equality is the per-link script
// etag, as in wave1-secret-baseline.mjs. The serving version stays the
// rollback and restore target; the release only proves the origin. A
// refused walk returns null, so the existing refusal stands; only its fixed
// check name is logged, never a value.
import {
  isSecretWrite,
  SECRET_CHAIN_CHECKS,
  SECRET_CHAIN_LISTING,
  walkSecretChain,
} from './gh446-secret-chain.mjs';

const MESSAGE = 'workers/message';
const TRIGGER = 'workers/triggered_by';
const SHA = /^[0-9a-f]{40}$/u;
const APP = /^[a-z0-9][a-z0-9-]*$/u;
const CHECKS = new Map(SECRET_CHAIN_CHECKS);

/** Triggers a pipeline upload records (as shared-secret-floor.mjs). */
export const RELEASE_TRIGGERS = Object.freeze([
  'upload',
  'version_upload',
  'create_version_api',
]);

/** The listing route the walk reads, newest first. */
export const originListingRoute = (worker) =>
  `${worker}/versions?per_page=${SECRET_CHAIN_LISTING}`;

/** A pipeline upload of `app` at `live`: its message is `<app> <live>`. */
export function isOriginRelease(version, app, live) {
  return (
    !isSecretWrite(version) &&
    RELEASE_TRIGGERS.includes(version?.annotations?.[TRIGGER]) &&
    typeof app === 'string' &&
    APP.test(app) &&
    typeof live === 'string' &&
    SHA.test(live) &&
    version.annotations[MESSAGE] === `${app} ${live}`
  );
}

/**
 * The workers/message that proves `version`'s origin: its own, unless a
 * secret write made it; then the walked release of `app` at `live`'s, or
 * null when the walk refuses. `readVersion(id)` and `readListing()` are the
 * provider reads; each version is read once.
 */
export async function originMessage({
  version,
  app,
  live,
  readVersion,
  readListing,
  log = console.error,
}) {
  const versions = new Map();
  const readOnce = (id) => {
    if (!versions.has(id)) versions.set(id, readVersion(id));
    return versions.get(id);
  };
  const head = await readOnce(version);
  if (!isSecretWrite(head)) return head?.annotations?.[MESSAGE] ?? null;
  try {
    const { release } = await walkSecretChain({
      head,
      listing: await readListing(),
      readVersion: readOnce,
      isRelease: (candidate) => isOriginRelease(candidate, app, live),
      moduleDigests: async (id) => ({
        etag: (await readOnce(id))?.resources?.script?.etag,
      }),
    });
    log(
      'Secret-write origin admitted: a pipeline release names the live build'
    );
    return release.annotations[MESSAGE];
  } catch (error) {
    log(
      `Secret-write origin not admitted: ${CHECKS.get(error?.message) ?? 'secret-baseline-refused'}`
    );
    return null;
  }
}
