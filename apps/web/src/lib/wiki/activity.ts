import 'server-only';

import type { WikiPageDetail } from '@tuturuuu/wiki-core/source';
import { type WikiPageRow, type WikiSpaceRow, wikiDb } from './db';
import type { WikiRequest } from './http';
import { listWikiBacklinks } from './pages';
import { listReadableWikiSpaces, loadWikiDisplayNames } from './spaces';

export async function isWikiPageStarred(userId: string, pageId: string) {
  const db = await wikiDb();
  const { data, error } = await db
    .from('wiki_page_stars')
    .select('page_id')
    .eq('page_id', pageId)
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

export async function setWikiPageStar(
  userId: string,
  pageId: string,
  starred: boolean
) {
  const db = await wikiDb();
  const table = db.from('wiki_page_stars');
  const { error } = await (starred
    ? table.upsert(
        { user_id: userId, page_id: pageId },
        { ignoreDuplicates: true }
      )
    : table.delete().eq('page_id', pageId).eq('user_id', userId));
  if (error) throw error;
}

const commentColumns =
  'id, author_id, body_md, created_at, updated_at, resolved_at' as const;

type CommentRow = {
  id: string;
  author_id: string | null;
  body_md: string;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
};

/** Comments expose a display name and an own-comment flag, never user ids. */
async function presentComments(
  context: Pick<WikiRequest, 'supabase' | 'actorId'>,
  rows: CommentRow[]
) {
  const ids = [...new Set(rows.flatMap((row) => row.author_id ?? []))];
  const names = await loadWikiDisplayNames(context.supabase, ids);
  return rows.map(({ author_id, ...comment }) => ({
    ...comment,
    author: {
      name: author_id ? (names.get(author_id) ?? null) : null,
      is_self: author_id === context.actorId,
    },
  }));
}

export async function listWikiPageComments(
  context: Pick<WikiRequest, 'supabase' | 'actorId'>,
  pageId: string
) {
  const db = await wikiDb();
  const { data, error } = await db
    .from('wiki_page_comments')
    .select(commentColumns)
    .eq('page_id', pageId)
    .order('created_at')
    .order('id')
    .limit(200);
  if (error) throw error;
  return presentComments(context, data ?? []);
}

export async function addWikiPageComment(
  context: Pick<WikiRequest, 'supabase' | 'actorId'>,
  pageId: string,
  body: string
) {
  const db = await wikiDb();
  const { data, error } = await db
    .from('wiki_page_comments')
    .insert({ page_id: pageId, author_id: context.actorId, body_md: body })
    .select(commentColumns)
    .single();
  if (error) throw error;
  const [comment] = await presentComments(context, [data]);
  return comment;
}

export async function wikiPageDetail(
  context: WikiRequest,
  space: WikiSpaceRow,
  page: WikiPageRow,
  redirectedFrom?: string
): Promise<WikiPageDetail> {
  const [spaces, names, starred] = await Promise.all([
    listReadableWikiSpaces(context.wsId, context.viewer),
    loadWikiDisplayNames(
      context.supabase,
      page.updated_by ? [page.updated_by] : []
    ),
    isWikiPageStarred(context.actorId, page.id),
  ]);
  const slugs = new Map(spaces.map((item) => [item.space.id, item.space.slug]));
  slugs.set(space.id, space.slug);
  const backlinks = await listWikiBacklinks(space, page.path, [
    ...slugs.keys(),
  ]);
  return {
    id: page.id,
    path: page.path,
    title: page.title,
    icon: page.icon,
    position: page.position,
    revision: page.revision,
    excerpt: page.excerpt,
    updated_at: page.updated_at,
    space_slug: space.slug,
    body: page.body_md,
    created_at: page.created_at,
    updated_by: page.updated_by
      ? { id: page.updated_by, name: names.get(page.updated_by) ?? null }
      : null,
    backlinks: backlinks.map(({ space_id, path, title }) => ({
      space_slug: slugs.get(space_id)!,
      path,
      title,
    })),
    starred,
    ...(redirectedFrom && { redirected_from: redirectedFrom }),
  };
}
