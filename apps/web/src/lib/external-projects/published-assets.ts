import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import type { ExternalProjectPublicationExclusion } from '@tuturuuu/types';
import {
  assetBytesDigest,
  readExternalProjectAssetBytes,
} from './asset-publication-bytes';
import { assetPublicationProofs } from './asset-publication-store';
import { isExternalProjectStoragePath } from './storage-path';
import { cachedVerifiedAsset } from './verified-asset-cache';
import {
  parseWebglPackageArtifactMetadata,
  WEBGL_PACKAGE_ASSET_TYPE,
  WEBGL_PACKAGE_METADATA_VERSION,
} from './webgl-package-artifact';

type Entry = {
  id: string;
  status?: string | null;
  published_at: string | null;
  updated_at: string;
  profile_data: unknown;
  metadata?: unknown;
};
type Asset = { id: string; entry_id: string | null; updated_at: string };
type Block = { id: string; entry_id: string; updated_at: string };
type AttachedAsset = Asset & {
  alt_text?: string | null;
  asset_type?: string;
  block_id?: string | null;
  metadata?: unknown;
  storage_path?: string | null;
};

export function publicationEventId(
  workspaceId: string,
  canonicalProjectId: string,
  entryId: string,
  kind: 'publish' | 'unpublish',
  revision: string
) {
  const digest = createHash('sha256')
    .update(
      JSON.stringify([workspaceId, canonicalProjectId, entryId, kind, revision])
    )
    .digest();
  digest[6] = (digest[6]! & 0x0f) | 0x80;
  digest[8] = (digest[8]! & 0x3f) | 0x80;
  const hex = digest.toString('hex');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20, 32),
  ].join('-');
}

export function assetPublicationProofId(
  workspaceId: string,
  canonicalProjectId: string,
  entry: Pick<Entry, 'id' | 'published_at' | 'updated_at'>
) {
  return publicationEventId(
    workspaceId,
    canonicalProjectId,
    entry.id,
    'publish',
    `${entry.published_at}/${entry.updated_at}`
  );
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function isEntryWebglPackage(asset: AttachedAsset) {
  if (asset.block_id || asset.asset_type !== WEBGL_PACKAGE_ASSET_TYPE)
    return false;
  const artifact = parseWebglPackageArtifactMetadata(asset.metadata);
  return (
    artifact?.version === WEBGL_PACKAGE_METADATA_VERSION &&
    artifact.rootPath === asset.storage_path
  );
}

function entryAssetReferences(entry: Entry) {
  const references = new Set<string>();
  const pending = [entry.profile_data, entry.metadata];
  while (pending.length > 0) {
    const value = pending.pop();
    if (typeof value === 'string') {
      references.add(value);
    } else {
      for (const child of Array.isArray(value)
        ? value
        : Object.values(record(value))) {
        pending.push(child);
      }
    }
  }
  return references;
}

export function publishedAssetManifest(
  entry: Entry,
  assets: AttachedAsset[],
  blocks: Block[]
) {
  const references = entryAssetReferences(entry);
  const studioMedia = record(record(entry.profile_data).studioMedia);
  const hasSelectedWebgl = typeof studioMedia.webgl === 'string';
  const blockIds = new Set(
    blocks
      .filter(
        (block) =>
          block.entry_id === entry.id &&
          beforePublication(block.updated_at, entry.published_at)
      )
      .map((block) => block.id)
  );
  return Object.fromEntries(
    assets
      .filter(
        (asset) =>
          asset.entry_id === entry.id &&
          beforePublication(asset.updated_at, entry.published_at) &&
          (references.has(asset.id) ||
            (asset.block_id != null && blockIds.has(asset.block_id)) ||
            (!hasSelectedWebgl && isEntryWebglPackage(asset)))
      )
      .map((asset) => [asset.id, asset.updated_at])
  );
}

export type AssetPublicationManifest = Record<
  string,
  { revision: string; sha256: string }
>;

function webglInventoryDigest(asset: AttachedAsset) {
  const artifact = parseWebglPackageArtifactMetadata(asset.metadata);
  if (
    !artifact ||
    artifact.version !== WEBGL_PACKAGE_METADATA_VERSION ||
    artifact.rootPath !== asset.storage_path
  )
    return null;
  return assetBytesDigest(
    Buffer.from(
      JSON.stringify([
        artifact.provider,
        artifact.rootPath,
        artifact.entryRelativePath,
        artifact.files,
        artifact.assetUrls,
      ])
    )
  );
}

export type CapturedAssetProofs = {
  manifest: AssetPublicationManifest;
  excludedAssets: ExternalProjectPublicationExclusion[];
};

export const MAX_PUBLISHED_ENTRY_ASSETS = 24;

export class PublicationAssetLimitError extends Error {
  constructor() {
    super(
      `An entry can publish up to ${MAX_PUBLISHED_ENTRY_ASSETS} media assets`
    );
  }
}

export async function captureAssetProofs({
  workspaceId,
  entry,
  assets,
  blocks,
}: {
  workspaceId: string;
  entry: Entry;
  assets: AttachedAsset[];
  blocks: Block[];
}): Promise<CapturedAssetProofs> {
  const references = publishedAssetManifest(entry, assets, blocks);
  const selected = assets.filter((asset) =>
    Object.hasOwn(references, asset.id)
  );
  if (selected.length > MAX_PUBLISHED_ENTRY_ASSETS) {
    throw new PublicationAssetLimitError();
  }
  const manifest: AssetPublicationManifest = {};
  const excludedAssets: ExternalProjectPublicationExclusion[] = [];
  for (let start = 0; start < selected.length; start += 2) {
    const results = await Promise.all(
      selected.slice(start, start + 2).map(async (asset) => {
        if (asset.asset_type === WEBGL_PACKAGE_ASSET_TYPE)
          return {
            asset,
            sha256: webglInventoryDigest(asset),
            tooLarge: false,
          };
        let tooLarge = false;
        const object = await readExternalProjectAssetBytes(
          workspaceId,
          asset.storage_path ?? null,
          () => {
            tooLarge = true;
          }
        );
        return {
          asset,
          sha256: object && assetBytesDigest(object.buffer),
          tooLarge,
        };
      })
    );
    for (const { asset, sha256, tooLarge } of results) {
      if (sha256) manifest[asset.id] = { revision: asset.updated_at, sha256 };
      else
        excludedAssets.push({
          assetId: asset.id,
          label:
            asset.alt_text ||
            posix.basename(asset.storage_path ?? '') ||
            asset.id,
          reason: tooLarge ? 'tooLarge' : 'unavailable',
        });
    }
  }
  return { manifest, excludedAssets };
}

function beforePublication(updated: string, published: string | null) {
  if (published === null) return false;
  const millis = Date.parse(updated) - Date.parse(published);
  if (millis !== 0) return millis < 0;
  const subMillisecond = (date: string) =>
    (date.match(/\.(\d{4,})/)?.[1] ?? '').padEnd(6, '0').slice(3, 6);
  return subMillisecond(updated) <= subMillisecond(published);
}

const PROOF_READS_AT_ONCE = 6;

export async function loadPublishedAssetManifests(
  admin: TypedSupabaseClient,
  workspaceId: string,
  canonicalProjectId: string,
  entries: Entry[]
) {
  const manifests = new Map<string, Record<string, unknown>>();
  const revisions = new Map<string, Entry>();
  for (const entry of entries) {
    if (!entry.published_at) continue;
    revisions.set(
      assetPublicationProofId(workspaceId, canonicalProjectId, entry),
      entry
    );
  }

  const ids = [...revisions.keys()];
  const batches: string[][] = [];
  for (let start = 0; start < ids.length; start += 50)
    batches.push(ids.slice(start, start + 50));
  // Up to PROOF_READS_AT_ONCE batches are read together. A wave's error decides the whole answer
  // before the next wave is read.
  const results = [];
  for (let at = 0; at < batches.length; at += PROOF_READS_AT_ONCE) {
    const wave = await Promise.all(
      batches
        .slice(at, at + PROOF_READS_AT_ONCE)
        .map((batch) =>
          assetPublicationProofs(admin)
            .select('id,entry_id,published_at,entry_updated_at,asset_revisions')
            .eq('ws_id', workspaceId)
            .eq('canonical_external_project_id', canonicalProjectId)
            .in('id', batch)
        )
    );
    for (const { error } of wave) {
      // Delivery can serve text while the proof migration rolls out.
      if (error?.code === '42P01' || error?.code === 'PGRST205')
        return new Map();
      if (error) throw new Error('Could not verify published media');
    }
    results.push(...wave);
  }
  for (const { data } of results) {
    for (const proof of data ?? []) {
      const entry = revisions.get(proof.id);
      if (
        !entry ||
        entry.id !== proof.entry_id ||
        entry.published_at !== proof.published_at ||
        entry.updated_at !== proof.entry_updated_at
      )
        continue;
      manifests.set(entry.id, record(proof.asset_revisions));
    }
  }

  return manifests;
}

export function publishedAssetDigest(
  manifests: Map<string, Record<string, unknown>>,
  asset: AttachedAsset
) {
  const manifest = asset.entry_id && manifests.get(asset.entry_id);
  if (!manifest || !Object.hasOwn(manifest, asset.id)) return null;
  const proof = record(manifest[asset.id]);
  if (
    proof.revision !== asset.updated_at ||
    typeof proof.sha256 !== 'string' ||
    !/^[0-9a-f]{64}$/.test(proof.sha256)
  )
    return null;
  if (asset.asset_type === WEBGL_PACKAGE_ASSET_TYPE)
    return webglInventoryDigest(asset) === proof.sha256 ? proof.sha256 : null;
  return proof.sha256;
}

export function isPublishedAsset(
  manifests: Map<string, Record<string, unknown>>,
  asset: AttachedAsset
) {
  return publishedAssetDigest(manifests, asset) !== null;
}

export function privateExternalProjectCollection(collection: {
  slug: string;
  config: unknown;
}) {
  return (
    collection.slug === 'contact-submissions' ||
    record(collection.config).privateDelivery === true
  );
}

/**
 * Publication proofs exist from migration 20261120141201 on. Entries last
 * published earlier, including published imports that never recorded
 * `published_at`, carry none. Their attached media stays public under the
 * rule in force then, provided neither the entry nor the asset has changed
 * since proofs began and the asset predates any recorded publication. Every
 * write to an entry stamps `updated_at`, so a proofed entry never qualifies,
 * and an edit to a pre-proof entry needs a publication, which writes a proof.
 */
export const ASSET_PUBLICATION_PROOFS_SINCE = '2026-11-20T14:12:01Z';
const proofsSince = Date.parse(ASSET_PUBLICATION_PROOFS_SINCE);

function predatesProofs(at: string) {
  const millis = Date.parse(at);
  return Number.isFinite(millis) && millis < proofsSince;
}

export function isPreProofPublication(
  entry: Pick<Entry, 'published_at' | 'updated_at'> & {
    status?: string | null;
  }
) {
  return (
    entry.status === 'published' &&
    predatesProofs(entry.updated_at) &&
    (entry.published_at === null || predatesProofs(entry.published_at))
  );
}

/**
 * An unstamped publication covers what existed before proofs did. Only media
 * with a stored object (or a WebGL inventory) can be served and withdrawn.
 */
function preProofMediaIsPublic(
  asset: AttachedAsset,
  entry: Pick<Entry, 'published_at'>
) {
  const unchanged =
    entry.published_at === null
      ? predatesProofs(asset.updated_at)
      : beforePublication(asset.updated_at, entry.published_at);
  return (
    unchanged &&
    (asset.asset_type === WEBGL_PACKAGE_ASSET_TYPE
      ? webglInventoryDigest(asset) !== null
      : isExternalProjectStoragePath(asset.storage_path))
  );
}

/** Decides which attached assets the public delivery may list. */
export async function loadPublicAssetFilter(
  admin: TypedSupabaseClient,
  {
    canonicalProjectId,
    pending,
    workspaceId,
  }: {
    canonicalProjectId: string;
    pending?: { entry: Entry; manifest: AssetPublicationManifest };
    workspaceId: string;
  },
  entries: Entry[]
) {
  const settled = entries.filter((entry) => entry.id !== pending?.entry.id);
  const manifests = await loadPublishedAssetManifests(
    admin,
    workspaceId,
    canonicalProjectId,
    settled
  );
  if (pending) manifests.set(pending.entry.id, pending.manifest);
  const preProof = new Map(
    settled.filter(isPreProofPublication).map((entry) => [entry.id, entry])
  );
  return (asset: AttachedAsset) => {
    if (isPublishedAsset(manifests, asset)) return true;
    const entry = asset.entry_id ? preProof.get(asset.entry_id) : undefined;
    return entry !== undefined && preProofMediaIsPublic(asset, entry);
  };
}

async function preProofAssetDigest(workspaceId: string, asset: AttachedAsset) {
  if (asset.asset_type === WEBGL_PACKAGE_ASSET_TYPE)
    return webglInventoryDigest(asset);
  const object = await cachedVerifiedAsset(
    `pre-proof/${workspaceId}/${asset.id}/${asset.updated_at}`,
    () => readExternalProjectAssetBytes(workspaceId, asset.storage_path ?? null)
  );
  return object && assetBytesDigest(object.buffer);
}

export async function readPublishedAssetDigest(
  admin: TypedSupabaseClient,
  workspaceId: string,
  canonicalProjectId: string,
  asset: AttachedAsset,
  parent: {
    published_at: string | null;
    updated_at: string;
    status: string;
    metadata: unknown;
    workspace_external_project_collections: {
      slug: string;
      config: unknown;
    } | null;
  } | null
) {
  if (
    !asset.entry_id ||
    parent?.status !== 'published' ||
    !parent.workspace_external_project_collections ||
    privateExternalProjectCollection(
      parent.workspace_external_project_collections
    ) ||
    record(parent.metadata).privateDelivery === true
  )
    return null;

  try {
    if (beforePublication(asset.updated_at, parent.published_at)) {
      const manifests = await loadPublishedAssetManifests(
        admin,
        workspaceId,
        canonicalProjectId,
        [
          {
            id: asset.entry_id,
            published_at: parent.published_at,
            updated_at: parent.updated_at,
            profile_data: null,
          },
        ]
      );
      const digest = publishedAssetDigest(manifests, asset);
      if (digest) return digest;
    }
    return isPreProofPublication(parent) && preProofMediaIsPublic(asset, parent)
      ? await preProofAssetDigest(workspaceId, asset)
      : null;
  } catch {
    return null;
  }
}
