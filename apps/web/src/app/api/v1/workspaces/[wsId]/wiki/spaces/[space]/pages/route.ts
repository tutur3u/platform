import {
  MAX_WIKI_PAGE_PUT_BYTES,
  wikiSourcePathSchema,
  wikiPagePutSchema,
} from '@tuturuuu/wiki-core/source';
import { previewWikiArchive } from '@/lib/wiki/archive-preview';
import {
  notFound,
  wikiBody,
  WikiHttpError,
  wikiInput,
  wikiSpaceRoute,
  wikiPutResponse,
  wikiJson,
} from '@/lib/wiki/http';
import {
  getWikiPage,
  listWikiPages,
  putWikiPageWithParents,
} from '@/lib/wiki/pages';

export const GET = wikiSpaceRoute(
  'canRead',
  async ({ access, query, space }) => {
    if (!query.has('archive_path'))
      return wikiJson({ pages: await listWikiPages(space.id) });

    if (!access.canEdit) throw new WikiHttpError(403, 'Forbidden');
    const path = wikiInput(wikiSourcePathSchema, query.get('archive_path'));
    const cursor = query.has('cursor')
      ? wikiInput(wikiSourcePathSchema, query.get('cursor'))
      : undefined;
    const root = await getWikiPage(space.id, path);
    if (!root || root.redirectedFrom) notFound();
    return wikiJson(await previewWikiArchive(space.id, root.page.path, cursor));
  }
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
