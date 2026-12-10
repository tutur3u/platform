import {
  MAX_WIKI_PAGE_PUT_BYTES,
  wikiPagePutSchema,
} from '@tuturuuu/wiki-core/source';
import {
  wikiBody,
  wikiSpaceRoute,
  wikiPutResponse,
  wikiJson,
} from '@/lib/wiki/http';
import { listWikiPages, putWikiPageWithParents } from '@/lib/wiki/pages';

export const GET = wikiSpaceRoute('canRead', async ({ space }) =>
  wikiJson({ pages: await listWikiPages(space.id) })
);

export const PUT = wikiSpaceRoute(
  'canEdit',
  async ({ space, actorId, req }) => {
    const input = await wikiBody(
      wikiPagePutSchema,
      req,
      MAX_WIKI_PAGE_PUT_BYTES
    );
    return wikiPutResponse(await putWikiPageWithParents(space, input, actorId));
  }
);
