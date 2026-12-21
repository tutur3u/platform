'use client';

import {
  createWorkspaceExternalProjectAsset,
  createWorkspaceExternalProjectBlock,
  createWorkspaceExternalProjectEntry,
  deleteWorkspaceExternalProjectEntry,
  getWorkspaceExternalProjectStudio,
  publishWorkspaceExternalProjectEntry,
  updateWorkspaceExternalProjectBlock,
  updateWorkspaceExternalProjectEntry,
  uploadWorkspaceExternalProjectAssetFile,
} from '@tuturuuu/internal-api/external-projects';
import type { SitePageBody } from '@/lib/site/site-model';

export const siteKeys = {
  site: (wsId: string) => ['wiki', wsId, 'site'] as const,
};

export const loadSite = (wsId: string) =>
  getWorkspaceExternalProjectStudio(wsId);

export interface SitePageFields {
  title: string;
  slug: string;
  summary: string;
}

export interface SaveSitePageOptions {
  editsBody?: boolean;
  beforeBlockWrite?: () => void;
  onBlockCreateStart?: () => void;
}

/**
 * Saves the page fields and its Markdown body. Only the page's own Markdown
 * block is written; its other blocks, relations and media stay untouched.
 */
export async function saveSitePage(
  wsId: string,
  entryId: string,
  fields: SitePageFields,
  body: SitePageBody,
  options?: SaveSitePageOptions
): Promise<{ blockId: string | null }> {
  await updateWorkspaceExternalProjectEntry(wsId, entryId, {
    title: fields.title,
    slug: fields.slug,
    summary: fields.summary || null,
  });
  if (options?.editsBody === false) {
    return { blockId: null };
  }
  if (body.blockId) {
    options?.beforeBlockWrite?.();
    await updateWorkspaceExternalProjectBlock(wsId, body.blockId, {
      content: { markdown: body.markdown },
    });
    return { blockId: body.blockId };
  }
  if (body.markdown.trim()) {
    options?.beforeBlockWrite?.();
    options?.onBlockCreateStart?.();
    const created = await createWorkspaceExternalProjectBlock(wsId, {
      block_type: 'markdown',
      content: { markdown: body.markdown },
      entry_id: entryId,
      sort_order: 0,
    });
    return { blockId: created?.id ?? null };
  }
  return { blockId: null };
}

export async function createSitePage(
  wsId: string,
  sectionId: string,
  fields: Pick<SitePageFields, 'title' | 'slug'>,
  sortOrder: number
) {
  const entry = await createWorkspaceExternalProjectEntry(wsId, {
    collection_id: sectionId,
    metadata: {},
    profile_data: {},
    slug: fields.slug,
    status: 'draft',
    title: fields.title,
  });
  if (sortOrder > 0) {
    await updateWorkspaceExternalProjectEntry(wsId, entry.id, {
      sort_order: sortOrder,
    });
  }
  return entry;
}

export const deleteSitePage = (wsId: string, entryId: string) =>
  deleteWorkspaceExternalProjectEntry(wsId, entryId);

export const publishSitePage = (
  wsId: string,
  entryId: string,
  publish: boolean
) =>
  publishWorkspaceExternalProjectEntry(
    wsId,
    entryId,
    publish ? 'publish' : 'unpublish'
  );

/** Writes positions one page at a time; stops at the first refusal. */
export async function moveSitePages(
  wsId: string,
  moves: ReadonlyArray<{ id: string; sortOrder: number }>
) {
  for (const move of moves) {
    await updateWorkspaceExternalProjectEntry(wsId, move.id, {
      sort_order: move.sortOrder,
    });
  }
}

/** Uploads an image to the page and adds it to the page's published media. */
export async function addSitePageImage(
  wsId: string,
  page: { id: string; slug: string },
  collectionType: string,
  file: File,
  alt: string
) {
  const upload = await uploadWorkspaceExternalProjectAssetFile(wsId, file, {
    collectionType,
    entrySlug: page.slug,
  });
  const asset = await createWorkspaceExternalProjectAsset(wsId, {
    alt_text: alt.trim() || file.name,
    asset_type: 'image',
    entry_id: page.id,
    metadata: {},
    sort_order: 0,
    source_url: null,
    storage_path: upload.path,
  });
  await updateWorkspaceExternalProjectEntry(wsId, page.id, {
    studio_media: { gallery: [asset.id] },
  });
  return asset;
}

export const setSitePageCover = (
  wsId: string,
  entryId: string,
  assetId: string
) =>
  updateWorkspaceExternalProjectEntry(wsId, entryId, {
    studio_media: { cover: assetId },
  });
