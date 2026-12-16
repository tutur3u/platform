import assert from 'node:assert/strict';

// Asset uploads are sized from the provider's own session answer, the way
// cf 1.0.0's uploader reads it: bulk mode makes one POST per bucket to
// `assets/upload?base64=true`; per-file mode (a session JWT claim, see
// singleAssetUploads) makes one POST per hash to
// `assets/upload/<hash>`. Each upload may be retried 5 times, plus 5 more on
// gateway errors.
export const ASSET_ATTEMPTS = 11;
const MAX_MANIFEST_ENTRIES = 20_000;
const ASSET_HASH = /^[a-f0-9]{32,64}$/u;
// Asset blobs are content-addressed and unreferenced until the version POST,
// which is always fully fenced; asset POSTs reuse a fence younger than this.
export const ASSET_FENCE_REUSE_MS = 10_000;

function singleAssetUploads(jwt) {
  try {
    const claims = JSON.parse(
      Buffer.from(jwt.split('.')[1], 'base64url').toString('utf8')
    );
    return claims?.wrangler_single_asset_uploads === true;
  } catch {
    return false;
  }
}

/**
 * The hashes a session request asks about, checked before the session is
 * fenced or forwarded. Throws on anything malformed.
 */
export function assetManifest(requestBody) {
  const manifest = JSON.parse(requestBody.toString('utf8'))?.manifest;
  assert.ok(
    manifest !== null &&
      typeof manifest === 'object' &&
      !Array.isArray(manifest)
  );
  const entries = Object.values(manifest);
  assert.ok(entries.length > 0 && entries.length <= MAX_MANIFEST_ENTRIES);
  const requested = new Set();
  for (const entry of entries) {
    assert.match(entry?.hash ?? '', ASSET_HASH);
    requested.add(entry.hash);
  }
  return requested;
}

/**
 * The asset upload plan from the provider's session answer: the hashes it
 * asked for (each one requested, each in one bucket), the upload mode, and
 * the POST budget. Throws on anything malformed.
 */
export function assetSessionPlan(requested, responseBody) {
  const result = JSON.parse(responseBody.toString('utf8'))?.result;
  assert.ok(typeof result?.jwt === 'string' && result.jwt.length > 0);
  const buckets = result.buckets ?? [];
  assert.ok(Array.isArray(buckets));
  const hashes = new Set();
  for (const bucket of buckets) {
    assert.ok(Array.isArray(bucket) && bucket.length > 0);
    for (const hash of bucket) {
      // A hash in two buckets would inflate the bulk budget.
      assert.ok(requested.has(hash) && !hashes.has(hash));
      hashes.add(hash);
    }
  }
  const perFile = singleAssetUploads(result.jwt);
  return {
    jwt: result.jwt,
    perFile,
    hashes,
    budget: (perFile ? hashes.size : buckets.length) * ASSET_ATTEMPTS,
  };
}

/** One session exchange: the request manifest and the provider's answer. */
export function assetUploadPlan(requestBody, responseBody) {
  return assetSessionPlan(assetManifest(requestBody), responseBody);
}
