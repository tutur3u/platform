import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { assetBytesDigest } from './asset-publication-bytes';
import {
  isPreProofPublication,
  loadPublicAssetFilter,
  readPublishedAssetDigest,
} from './published-assets';

vi.mock('server-only', () => ({}));
const readBytes = vi.hoisted(() => vi.fn());
vi.mock('./asset-publication-bytes', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./asset-publication-bytes')>()),
  readExternalProjectAssetBytes: readBytes,
}));

const before = '2026-09-15T10:53:24.909331+00:00';
const after = '2026-11-21T00:00:00Z';
// A published import: never stamped with `published_at`, never proofed.
const imported = {
  id: 'imported',
  status: 'published',
  published_at: null,
  updated_at: before,
  profile_data: { feature: true },
};
const cover = {
  id: 'cover',
  entry_id: imported.id,
  updated_at: before,
  storage_path: 'external-projects/richfield/articles/cover.png',
};
const bytes = Buffer.from('cover image');

// No proof matches: the entries below were never published with one.
function database() {
  const reads: string[][] = [];
  const query = {
    select: () => query,
    eq: () => query,
    in: async (_column: string, ids: string[]) => {
      reads.push(ids);
      return { data: [], error: null };
    },
  };
  return {
    admin: {
      schema: () => ({ from: () => query }),
    } as unknown as TypedSupabaseClient,
    reads,
  };
}

const scope = { canonicalProjectId: 'project', workspaceId: 'workspace' };
const parent = {
  ...imported,
  metadata: {},
  workspace_external_project_collections: { slug: 'articles', config: {} },
};

describe('media of entries published before publication proofs', () => {
  beforeEach(() => {
    readBytes.mockReset();
    readBytes.mockResolvedValue({ buffer: bytes, contentType: 'image/png' });
  });

  it('recognises only unchanged published entries from before proofs', () => {
    expect(isPreProofPublication(imported)).toBe(true);
    expect(
      isPreProofPublication({ ...imported, published_at: '2026-08-01T00:00Z' })
    ).toBe(true);
    expect(isPreProofPublication({ ...imported, status: 'draft' })).toBe(false);
    expect(isPreProofPublication({ ...imported, updated_at: after })).toBe(
      false
    );
    expect(isPreProofPublication({ ...imported, published_at: after })).toBe(
      false
    );
  });

  it('lists attached media of a pre-proof publication in public delivery', async () => {
    const { admin } = database();
    const isPublic = await loadPublicAssetFilter(admin, scope, [imported]);
    expect(isPublic(cover)).toBe(true);
    // Media changed after proofs began needs a publication.
    expect(isPublic({ ...cover, id: 'late', updated_at: after })).toBe(false);
    expect(isPublic({ ...cover, entry_id: 'other-entry' })).toBe(false);
    expect(isPublic({ ...cover, entry_id: null })).toBe(false);
    // Linked media without a stored object cannot be withdrawn.
    expect(isPublic({ ...cover, storage_path: null })).toBe(false);
  });

  it('keeps media changed after a stamped pre-proof publication private', async () => {
    const stamped = { ...imported, published_at: '2026-10-01T00:00:00Z' };
    const { admin } = database();
    const isPublic = await loadPublicAssetFilter(admin, scope, [stamped]);
    expect(isPublic({ ...cover, updated_at: '2026-09-30T00:00:00Z' })).toBe(
      true
    );
    expect(isPublic({ ...cover, updated_at: '2026-10-02T00:00:00Z' })).toBe(
      false
    );
  });

  it('keeps media private once the entry is edited or unpublished', async () => {
    const edited = { ...imported, updated_at: after };
    const draft = { ...imported, id: 'draft', status: 'draft' };
    const { admin } = database();
    const isPublic = await loadPublicAssetFilter(admin, scope, [edited, draft]);
    expect(isPublic(cover)).toBe(false);
    expect(isPublic({ ...cover, entry_id: draft.id })).toBe(false);
  });

  it('judges a proofed publication by its proof alone', async () => {
    // Publishing stamps `updated_at`, so a proofed entry postdates the cutover.
    const proofed = {
      ...imported,
      published_at: after,
      updated_at: after,
    };
    const { admin, reads } = database();
    const isPublic = await loadPublicAssetFilter(admin, scope, [proofed]);
    expect(reads).toHaveLength(1);
    expect(isPublic(cover)).toBe(false);
  });

  it('serves pre-proof media on the direct asset path under its byte digest', async () => {
    const { admin } = database();
    expect(
      await readPublishedAssetDigest(
        admin,
        'workspace',
        'project',
        cover,
        parent
      )
    ).toBe(assetBytesDigest(bytes));
    expect(readBytes).toHaveBeenCalledWith('workspace', cover.storage_path);
  });

  it.each([
    ['a draft parent', { ...parent, status: 'draft' }, cover],
    ['an edited parent', { ...parent, updated_at: after }, cover],
    [
      'a private collection',
      {
        ...parent,
        workspace_external_project_collections: {
          slug: 'contact-submissions',
          config: {},
        },
      },
      cover,
    ],
    [
      'a private entry',
      { ...parent, metadata: { privateDelivery: true } },
      cover,
    ],
    ['media changed after proofs', parent, { ...cover, updated_at: after }],
    ['linked media', parent, { ...cover, storage_path: null }],
    [
      'media changed after a stamped publication',
      { ...parent, published_at: '2026-09-01T00:00:00Z' },
      cover,
    ],
  ])('keeps the direct asset path private for %s', async (_, owner, asset) => {
    const { admin } = database();
    expect(
      await readPublishedAssetDigest(
        admin,
        'workspace',
        'project',
        asset,
        owner
      )
    ).toBeNull();
    expect(readBytes).not.toHaveBeenCalled();
  });
});
