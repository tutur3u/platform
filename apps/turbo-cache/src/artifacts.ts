import type { CacheConfig, R2BucketLike } from './config';
import type { Family } from './identity';

// A snapshot is one signed file per main run. Both parts of its name come from
// verified claims, never from the request.
export function snapshotKey(family: Family, runId: number) {
  return `v2/${family}/${runId}`;
}

// Base64 of a 64-byte Ed25519 signature. Readers verify it against the public
// key they hold; the Worker only insists that one is present.
const TAG = /^[A-Za-z0-9+/]{86}==$/;

export type Upload =
  | { ok: true; length: number; tag: string }
  | { ok: false; status: number; error: string };

export function checkUpload(request: Request, config: CacheConfig): Upload {
  const rawLength = request.headers.get('content-length');
  if (!rawLength || !/^\d{1,12}$/.test(rawLength))
    return { ok: false, status: 411, error: 'length_required' };
  const length = Number(rawLength);
  if (length < 1 || !request.body)
    return { ok: false, status: 400, error: 'empty_artifact' };
  if (length > config.maxArtifactBytes)
    return { ok: false, status: 413, error: 'artifact_too_large' };
  const tag = request.headers.get('x-artifact-tag') ?? '';
  if (!TAG.test(tag))
    return { ok: false, status: 400, error: 'signature_required' };
  return { ok: true, length, tag };
}

export async function writeSnapshot(
  bucket: R2BucketLike,
  key: string,
  request: Request,
  tag: string
) {
  if (!request.body) return false;
  const stored = await bucket.put(key, request.body, {
    customMetadata: { tag },
    httpMetadata: { contentType: 'application/octet-stream' },
    // Create only. R2 answers null when the object already exists.
    onlyIf: new Headers({ 'If-None-Match': '*' }),
  });
  return stored !== null;
}

export async function readSnapshot(
  bucket: R2BucketLike,
  key: string,
  runId: number,
  config: CacheConfig,
  now: Date
) {
  const object = await bucket.get(key);
  if (!object) return null;
  const tag = object.customMetadata?.tag;
  // R2 lifecycle expiry bounds storage; this check keeps a missing or delayed
  // lifecycle rule from serving a snapshot past its age limit.
  if (!tag || now.getTime() - object.uploaded.getTime() > config.ttlMs) {
    await object.body.cancel();
    return null;
  }
  return new Response(object.body, {
    headers: {
      'Cache-Control': 'no-store',
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(object.size),
      'x-artifact-tag': tag,
      // Readers compare this with the run named in the signed content.
      'x-snapshot-run': String(runId),
    },
  });
}
