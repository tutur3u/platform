import 'server-only';

import {
  type WikiPagePut,
  type WikiPutResult,
  type WikiPutStatus,
  wikiExcerpt,
  wikiLinkIndex,
  wikiSearchColumns,
} from '@tuturuuu/wiki-core/source';
import type { WikiClient, WikiSpaceRow } from './db';
import { wikiPlaceholderPage } from './write-protection';

function wikiPageSaveArgs(
  space: Pick<WikiSpaceRow, 'id' | 'slug'>,
  input: WikiPagePut,
  actorId: string,
  { search_title, search_body }: ReturnType<typeof wikiSearchColumns>
) {
  return {
    p_space_id: space.id,
    p_path: input.path,
    p_title: input.title.trim(),
    p_body_md: input.body,
    p_excerpt: wikiExcerpt(input.body, 380),
    p_search_title: search_title.slice(0, 400),
    p_search_body: search_body,
    p_icon: input.icon ?? null,
    p_position: input.position ?? null,
    p_base_revision: input.base_revision ?? null,
    p_message: input.message ?? null,
    p_agent_label: input.agent_label ?? null,
    p_actor: actorId,
    p_links: wikiLinkIndex(input.body, space.slug),
  };
}

export async function saveWikiPage(
  db: WikiClient,
  space: Pick<WikiSpaceRow, 'id' | 'slug'>,
  input: WikiPagePut,
  actorId: string,
  createOnly: boolean,
  searchColumns = wikiSearchColumns(input.title, input.body)
): Promise<WikiPutResult> {
  const { data, error } = await db.rpc('wiki_put_page', {
    ...wikiPageSaveArgs(space, input, actorId, searchColumns),
    ...(createOnly && { p_create_only: true }),
  });
  if (error?.code === '23505') {
    return {
      path: input.path,
      status: 'conflict',
      page_id: null,
      revision: null,
    };
  }
  const row = data?.[0];
  if (error || !row) {
    console.error('Wiki page save failed', error?.code);
    throw new Error('Wiki page save failed');
  }
  return {
    path: input.path,
    status: row.status as WikiPutStatus,
    page_id: row.page_id,
    revision: row.revision,
  };
}

export async function createMissingWikiParents(
  db: WikiClient,
  space: Pick<WikiSpaceRow, 'id' | 'slug'>,
  ancestors: readonly string[],
  actorId: string
) {
  if (!ancestors.length) return null;
  const { data: existing, error } = await db
    .from('wiki_pages')
    .select('path, archived_at')
    .eq('space_id', space.id)
    .in('path', ancestors);
  if (error) {
    console.error('Wiki parent lookup failed', error.code);
    throw new Error('Wiki parent lookup failed');
  }
  if (existing.some((page) => page.archived_at !== null))
    return 'parent_missing';
  const live = new Set(existing.map((page) => page.path));
  for (const path of ancestors) {
    if (live.has(path)) continue;
    const result = await saveWikiPage(
      db,
      space,
      wikiPlaceholderPage(path),
      actorId,
      true
    );
    if (result.status === 'parent_missing' || result.status === 'conflict')
      return result.status;
  }
  return null;
}
