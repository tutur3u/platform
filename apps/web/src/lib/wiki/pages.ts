import 'server-only';

import {
  type WikiPagePut,
  type WikiPageSummary,
  type WikiPutResult,
  wikiSearchColumns,
  wikiSourcePathSchema,
} from '@tuturuuu/wiki-core/source';
import { type WikiPageRow, type WikiSpaceRow, wikiDb } from './db';
import { createMissingWikiParents, saveWikiPage } from './page-save';
import { putProtectedWikiPage } from './protected-put';
import { wikiParentPaths } from './write-protection';

export const summaryColumns =
  'id, path, title, icon, position, revision, excerpt, updated_at' as const;

function fail(context: string, error: { code?: string } | null): never {
  console.error(`Wiki ${context} failed`, error?.code);
  throw new Error(`Wiki ${context} failed`);
}

/** Live (non-archived) pages of a space, for the tree and exports. */
export async function listWikiPages(
  spaceId: string,
  { limit = 2000 }: { limit?: number } = {}
): Promise<WikiPageSummary[]> {
  const db = await wikiDb();
  const pages: WikiPageSummary[] = [];
  while (pages.length < limit) {
    const size = Math.min(250, limit - pages.length);
    const { data, error } = await db
      .from('wiki_pages')
      .select(summaryColumns)
      .eq('space_id', spaceId)
      .is('archived_at', null)
      .order('path')
      .range(pages.length, pages.length + size - 1);
    if (error) fail('page list', error);
    pages.push(...data);
    if (data.length < size) break;
  }
  return pages;
}

/**
 * Loads a live page by path, following move redirects. `redirectedFrom`
 * tells the caller to send the reader to the canonical path.
 */
export async function getWikiPage(
  spaceId: string,
  path: string
): Promise<{ page: WikiPageRow; redirectedFrom?: string } | null> {
  const db = await wikiDb();
  const { data, error } = await db
    .from('wiki_pages')
    .select('*')
    .eq('space_id', spaceId)
    .eq('path', path)
    .is('archived_at', null)
    .maybeSingle();
  if (error) fail('page read', error);
  if (data) return { page: data };
  const { data: redirect, error: redirectError } = await db
    .from('wiki_page_redirects')
    .select('page_id')
    .eq('space_id', spaceId)
    .eq('from_path', path)
    .maybeSingle();
  if (redirectError) fail('redirect read', redirectError);
  if (!redirect) return null;
  const { data: target, error: targetError } = await db
    .from('wiki_pages')
    .select('*')
    .eq('id', redirect.page_id)
    .eq('space_id', spaceId)
    .is('archived_at', null)
    .maybeSingle();
  if (targetError) fail('redirect target read', targetError);
  return target ? { page: target, redirectedFrom: path } : null;
}

/** Idempotent create-or-update by path through private.wiki_put_page. */
export async function putWikiPage(
  space: Pick<WikiSpaceRow, 'id' | 'slug'>,
  input: WikiPagePut,
  actorId: string,
  {
    createOnly = false,
    requireLivePageId,
  }: {
    createOnly?: boolean;
    requireLivePageId?: string;
  } = {}
): Promise<WikiPutResult> {
  const db = await wikiDb();
  if (requireLivePageId) {
    const { data: current, error } = await db
      .from('wiki_pages')
      .select('id, revision, archived_at')
      .eq('id', requireLivePageId)
      .eq('space_id', space.id)
      .eq('path', input.path)
      .maybeSingle();
    if (error) fail('restore target lookup', error);
    if (
      !current ||
      current.archived_at !== null ||
      current.revision !== input.base_revision
    ) {
      const reason = !current
        ? 'page_mismatch'
        : current.archived_at !== null
          ? 'archived'
          : 'revision_mismatch';
      const refusal = {
        path: input.path,
        status: 'conflict',
        reason,
        page_id: current?.id ?? null,
        revision: current?.revision ?? null,
      } as const;
      return refusal;
    }
  }
  const { search_title, search_body } = wikiSearchColumns(
    input.title,
    input.body
  );
  return saveWikiPage(db, space, input, actorId, createOnly, {
    search_title,
    search_body,
  });
}

/**
 * Puts a page and, when `create_parents` is set, any missing ancestors as
 * empty placeholder pages titled after their slug.
 */
export async function putWikiPageWithParents(
  space: Pick<WikiSpaceRow, 'id' | 'slug'>,
  input: WikiPagePut,
  actorId: string
): Promise<WikiPutResult> {
  if (input.protection)
    return putProtectedWikiPage(space, input, actorId, input.protection);
  const first = await putWikiPage(space, input, actorId);
  if (first.status !== 'parent_missing' || !input.create_parents) return first;
  const db = await wikiDb();
  const blocked = await createMissingWikiParents(
    db,
    space,
    wikiParentPaths(input.path),
    actorId
  );
  if (blocked) return { ...first, status: blocked };
  return saveWikiPage(db, space, input, actorId, false);
}

/** Archives a page and its subtree. */
export async function archiveWikiPage(
  spaceId: string,
  path: string,
  actorId: string
): Promise<number> {
  const db = await wikiDb();
  const now = new Date().toISOString();
  const canonicalPath = wikiSourcePathSchema.parse(path);
  const { data, error } = await db
    .from('wiki_pages')
    .update({ archived_at: now, updated_at: now, updated_by: actorId })
    .eq('space_id', spaceId)
    .is('archived_at', null)
    .or(`path.eq.${canonicalPath},path.like.${canonicalPath}/%`)
    .select('id');
  if (error) fail('page archive', error);
  return data?.length ?? 0;
}

export async function moveWikiPage(
  spaceId: string,
  pageId: string,
  toPath: string,
  baseRevision: number,
  actorId: string
): Promise<{ status: string; path: string | null }> {
  const db = await wikiDb();
  const { data, error } = await db.rpc('wiki_move_page', {
    p_space_id: spaceId,
    p_page_id: pageId,
    p_to_path: toPath,
    p_base_revision: baseRevision,
    p_actor: actorId,
  });
  if (error?.code === '23505') return { status: 'path_taken', path: null };
  const result = data?.[0];
  if (error || !result) fail('page move', error);
  return result;
}

export async function reorderWikiPages(
  spaceId: string,
  positions: readonly { id: string; position: number }[]
): Promise<void> {
  const db = await wikiDb();
  for (const { id, position } of positions) {
    const { error } = await db
      .from('wiki_pages')
      .update({ position })
      .eq('id', id)
      .eq('space_id', spaceId)
      .is('archived_at', null);
    if (error) fail('page reorder', error);
  }
}

export async function listWikiRevisions(
  spaceId: string,
  pageId: string,
  limit = 100
) {
  const db = await wikiDb();
  const { data, error } = await db
    .from('wiki_page_revisions')
    .select(
      'revision, path, title, message, agent_label, created_by, created_at, wiki_pages!inner()'
    )
    .eq('page_id', pageId)
    .eq('wiki_pages.space_id', spaceId)
    .order('revision', { ascending: false })
    .limit(limit);
  if (error) fail('revision list', error);
  return data ?? [];
}

export async function getWikiRevision(
  spaceId: string,
  pageId: string,
  revision: number
) {
  const db = await wikiDb();
  const { data, error } = await db
    .from('wiki_page_revisions')
    .select('*, wiki_pages!inner()')
    .eq('page_id', pageId)
    .eq('wiki_pages.space_id', spaceId)
    .eq('revision', revision)
    .maybeSingle();
  if (error) fail('revision read', error);
  return data;
}

/** Pages in readable spaces of this workspace that link to `path`. */
export async function listWikiBacklinks(
  space: Pick<WikiSpaceRow, 'slug' | 'ws_id'>,
  path: string,
  readableSpaceIds: readonly string[]
): Promise<
  { page_id: string; space_id: string; path: string; title: string }[]
> {
  if (readableSpaceIds.length === 0) return [];
  const db = await wikiDb();
  const backlinks: {
    page_id: string;
    space_id: string;
    path: string;
    title: string;
  }[] = [];
  for (let offset = 0; offset < readableSpaceIds.length; offset += 100) {
    const { data, error } = await db
      .from('wiki_page_links')
      .select(
        'page_id, wiki_pages!inner(space_id, path, title, wiki_spaces!inner())'
      )
      .eq('target_space_slug', space.slug)
      .eq('target_path', path)
      .in('wiki_pages.space_id', readableSpaceIds.slice(offset, offset + 100))
      .eq('wiki_pages.wiki_spaces.ws_id', space.ws_id)
      .is('wiki_pages.archived_at', null)
      .order('page_id')
      .limit(200 - backlinks.length);
    if (error) fail('backlink list', error);
    for (const link of data) {
      const { space_id, path, title } = link.wiki_pages;
      backlinks.push({ page_id: link.page_id, space_id, path, title });
    }
    if (backlinks.length === 200) break;
  }
  return backlinks;
}
