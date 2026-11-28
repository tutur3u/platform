import { wikiCommentCreateSchema } from '@tuturuuu/wiki-core/source';
import { addWikiPageComment, listWikiPageComments } from '@/lib/wiki/activity';
import { wikiBody, wikiJson } from '@/lib/wiki/http';
import { wikiPageRoute } from '@/lib/wiki/page-http';

export const GET = wikiPageRoute('member', async (context) =>
  wikiJson({
    comments: await listWikiPageComments(context, context.page.id),
  })
);

export const POST = wikiPageRoute('member', async (context) => {
  const { body } = await wikiBody(wikiCommentCreateSchema, context.req);
  return wikiJson(
    { comment: await addWikiPageComment(context, context.page.id, body) },
    201
  );
});
