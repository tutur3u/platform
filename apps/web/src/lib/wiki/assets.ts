import 'server-only';

import { createHash } from 'node:crypto';
import {
  sniffImageFormat,
  stripImageMetadata,
} from '@tuturuuu/storage-core/image-metadata-strip';
import {
  downloadWorkspaceStorageObjectForProvider,
  resolveWorkspaceStorageProvider,
  uploadWorkspaceStorageFileDirectToProvider,
  WorkspaceStorageError,
} from '@tuturuuu/storage-core/workspace-storage-provider';
import {
  MAX_WIKI_ASSET_BYTES,
  wikiAssetPathPrefix,
} from '@tuturuuu/wiki-core/source';
import type { WikiSpaceRow } from './db';
import { notFound, WikiHttpError } from './http';
import {
  readWikiImageDimensions,
  type WikiImageFormat,
  wikiImageDimensionsAllowed,
} from './image-dimensions';

/**
 * Raster formats Wiki pages store and serve inline. GIF is excluded until a
 * bounded GIF metadata stripper exists: its extension blocks (comments,
 * XMP) would otherwise be stored and served as received.
 */
const contentTypes: Record<WikiImageFormat, string> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

function wikiImageFormat(bytes: Uint8Array): WikiImageFormat | null {
  const format = sniffImageFormat(bytes);
  return format && format !== 'gif' ? format : null;
}

const sha256Pattern = /^[0-9a-f]{64}$/;

function sha256(bytes: Uint8Array) {
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * Objects live under the service-only `.tuturuuu/` root of the workspace
 * bucket (Drive never lists it and storage RLS denies every user), keyed by
 * space id so one space's digest never resolves in another space.
 */
export function wikiAssetStoragePath(spaceId: string, digest: string) {
  return `.tuturuuu/wiki-assets/${spaceId}/${digest}`;
}

async function readBoundedBytes(req: Request, maxBytes: number) {
  const tooLarge = () => new WikiHttpError(413, 'Wiki image exceeds 10 MB');
  if (Number(req.headers.get('content-length')) > maxBytes) throw tooLarge();
  const reader = req.body?.getReader();
  if (!reader) throw new WikiHttpError(400, 'Expected an image body');
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maxBytes) {
        void reader.cancel().catch(() => undefined);
        throw tooLarge();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/**
 * Stores an uploaded image by the sha256 of its stored bytes. The format
 * comes from the bytes, never the declared type, and must be PNG, JPEG or
 * WebP. Metadata (EXIF/GPS, XMP, text) is stripped first; images that fail
 * to parse or declare more than 16384 px a side or 64 megapixels are
 * refused. Re-uploading identical bytes is a no-op.
 */
export async function storeWikiAsset(
  wsId: string,
  space: Pick<WikiSpaceRow, 'id' | 'slug'>,
  req: Request
) {
  const raw = await readBoundedBytes(req, MAX_WIKI_ASSET_BYTES);
  if (raw.byteLength === 0) throw new WikiHttpError(400, 'Image is empty');
  const format = wikiImageFormat(raw);
  if (!format)
    throw new WikiHttpError(
      415,
      'Only PNG, JPEG and WebP images are supported'
    );
  const stripped = stripImageMetadata(raw);
  if (!stripped.ok)
    throw new WikiHttpError(422, 'This image could not be processed');
  const bytes = stripped.bytes;
  if (!wikiImageDimensionsAllowed(readWikiImageDimensions(bytes, format)))
    throw new WikiHttpError(
      422,
      'Images may be at most 16384 pixels a side and 64 megapixels'
    );
  const digest = sha256(bytes);
  const { provider } = await resolveWorkspaceStorageProvider(wsId);
  try {
    await uploadWorkspaceStorageFileDirectToProvider(
      wsId,
      provider,
      wikiAssetStoragePath(space.id, digest),
      bytes,
      { contentType: contentTypes[format], upsert: false }
    );
  } catch (error) {
    if (!(error instanceof WorkspaceStorageError)) throw error;
    // Content addressing: an existing object already holds these bytes.
    if (error.status !== 409) {
      if (error.status === 413) throw new WikiHttpError(413, error.message);
      throw error;
    }
  }
  return {
    sha256: digest,
    url: `${wikiAssetPathPrefix(wsId, space.slug)}/${digest}`,
    content_type: contentTypes[format],
    size: bytes.byteLength,
  };
}

/**
 * Loads a stored image for a reader who already passed the space check.
 * The type is re-sniffed and the digest re-verified, so a replaced or
 * foreign object is never served under this URL.
 */
export async function loadWikiAsset(
  wsId: string,
  spaceId: string,
  digest: string
) {
  if (!sha256Pattern.test(digest)) notFound('Wiki asset not found');
  const { provider } = await resolveWorkspaceStorageProvider(wsId);
  let buffer: Uint8Array;
  try {
    ({ buffer } = await downloadWorkspaceStorageObjectForProvider(
      wsId,
      provider,
      wikiAssetStoragePath(spaceId, digest)
    ));
  } catch (error) {
    if (error instanceof WorkspaceStorageError && error.status === 404)
      notFound('Wiki asset not found');
    throw error;
  }
  if (sha256(buffer) !== digest) notFound('Wiki asset not found');
  // Anything outside the upload allowlist (including GIF) downloads.
  const format = wikiImageFormat(buffer);
  return {
    bytes: buffer,
    contentType: format ? contentTypes[format] : 'application/octet-stream',
    inline: format !== null,
    extension: format === 'jpeg' ? 'jpg' : (format ?? 'bin'),
  };
}

/** Headers for a served asset; Cache-Control comes from the Wiki route. */
export function wikiAssetHeaders(
  digest: string,
  asset: Awaited<ReturnType<typeof loadWikiAsset>>
) {
  const name = `${digest}.${asset.extension}`;
  return {
    'Content-Type': asset.contentType,
    'Content-Length': String(asset.bytes.byteLength),
    'Content-Disposition': `${asset.inline ? 'inline' : 'attachment'}; filename="${name}"`,
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'Cross-Origin-Resource-Policy': 'same-origin',
    'X-Content-Type-Options': 'nosniff',
  };
}
