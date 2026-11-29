import 'server-only';

import { wikiDb } from './db';
import { notFound, WikiHttpError, type WikiSpaceRequest } from './http';
import { loadWikiDisplayNames } from './spaces';

type CommentActor = Pick<WikiSpaceRequest, 'supabase' | 'actorId'>;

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
async function presentComments(context: CommentActor, rows: CommentRow[]) {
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
  context: CommentActor,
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
  context: CommentActor,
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

/** The comment on this page, or a 404 for a missing or foreign comment id. */
async function loadPageComment(pageId: string, commentId: string) {
  const db = await wikiDb();
  const { data, error } = await db
    .from('wiki_page_comments')
    .select(commentColumns)
    .eq('id', commentId)
    .eq('page_id', pageId)
    .maybeSingle();
  if (error) throw error;
  if (!data) notFound('Wiki comment not found');
  return data;
}

type CommentContext = CommentActor & Pick<WikiSpaceRequest, 'access'>;

/** Authors and space editors resolve or reopen a discussion. */
export async function setWikiPageCommentResolved(
  context: CommentContext,
  pageId: string,
  commentId: string,
  resolved: boolean
) {
  const comment = await loadPageComment(pageId, commentId);
  if (comment.author_id !== context.actorId && !context.access.canEdit)
    throw new WikiHttpError(403, 'Forbidden');
  const db = await wikiDb();
  const { data, error } = await db
    .from('wiki_page_comments')
    .update({ resolved_at: resolved ? new Date().toISOString() : null })
    .eq('id', commentId)
    .eq('page_id', pageId)
    .select(commentColumns)
    .maybeSingle();
  if (error) throw error;
  if (!data) notFound('Wiki comment not found');
  const [presented] = await presentComments(context, [data]);
  return presented;
}

/** Authors delete their own comments; space managers delete any. */
export async function deleteWikiPageComment(
  context: CommentContext,
  pageId: string,
  commentId: string
) {
  const comment = await loadPageComment(pageId, commentId);
  if (comment.author_id !== context.actorId && !context.access.canManage)
    throw new WikiHttpError(403, 'Forbidden');
  const db = await wikiDb();
  const { error } = await db
    .from('wiki_page_comments')
    .delete()
    .eq('id', commentId)
    .eq('page_id', pageId);
  if (error) throw error;
}
