import { wikiPageRestoreSchema } from '@tuturuuu/wiki-core/source';
import { notFound, wikiBody, wikiPutResponse } from '@/lib/wiki/http';
import { wikiPageRoute } from '@/lib/wiki/page-http';
import { getWikiRevision, putWikiPage } from '@/lib/wiki/pages';

export const POST = wikiPageRoute(
  'canEdit',
  async ({ actorId, page, req, space }) => {
    const input = await wikiBody(wikiPageRestoreSchema, req);
    const revision = await getWikiRevision(space.id, page.id, input.revision);
    if (!revision) notFound('Wiki revision not found');
    const result = await putWikiPage(
      space,
      {
        path: page.path,
        title: revision.title,
        body: revision.body_md,
        icon: page.icon,
        base_revision: input.base_revision,
        message: `Restored revision ${input.revision}`,
      },
      actorId
    );
    return wikiPutResponse(result);
  }
);
