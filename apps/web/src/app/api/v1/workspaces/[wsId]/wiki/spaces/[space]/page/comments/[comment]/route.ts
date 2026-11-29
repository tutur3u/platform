import { wikiCommentUpdateSchema } from '@tuturuuu/wiki-core/source';
import { z } from 'zod';
import {
  deleteWikiPageComment,
  setWikiPageCommentResolved,
} from '@/lib/wiki/comments';
import { notFound, wikiBody, wikiJson } from '@/lib/wiki/http';
import { wikiPageRoute } from '@/lib/wiki/page-http';

type Params = { wsId: string; space: string; comment: string };

function commentId(params: Params) {
  const id = z.guid().safeParse(params.comment);
  if (!id.success) notFound('Wiki comment not found');
  return id.data;
}

/** Resolves or reopens a comment: its author or a space editor. */
export const PATCH = wikiPageRoute<Params>(
  'member',
  async (context, params) => {
    const id = commentId(params);
    const { resolved } = await wikiBody(wikiCommentUpdateSchema, context.req);
    return wikiJson({
      comment: await setWikiPageCommentResolved(
        context,
        context.page.id,
        id,
        resolved
      ),
    });
  }
);

/** Deletes a comment: its author or a space manager. */
export const DELETE = wikiPageRoute<Params>(
  'member',
  async (context, params) => {
    await deleteWikiPageComment(context, context.page.id, commentId(params));
    return new Response(null, { status: 204 });
  }
);
