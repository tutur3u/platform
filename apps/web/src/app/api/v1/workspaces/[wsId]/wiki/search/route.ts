import { wikiSearchParamsSchema } from '@tuturuuu/wiki-core/source';
import { loadWikiSpaceForViewer } from '@/lib/wiki/access';
import { notFound, wikiInput, wikiJson, wikiRoute } from '@/lib/wiki/http';
import { searchWikiPages } from '@/lib/wiki/search';
import {
  listReadableWikiSpaces,
  type ReadableWikiSpace,
} from '@/lib/wiki/spaces';

function searchInput(query: URLSearchParams) {
  return wikiInput(wikiSearchParamsSchema, {
    q: query.get('q'),
    space: query.get('space') ?? undefined,
    limit: query.get('limit') ?? undefined,
  });
}

export const GET = wikiRoute(
  async ({ query, shareToken, viewer, wsId }) => {
    const input = searchInput(query);
    let spaces: ReadableWikiSpace[];
    if (input.space) {
      const match = await loadWikiSpaceForViewer({
        wsId,
        viewer,
        slug: input.space,
        shareToken,
      });
      if (!match || match.space.archived_at) notFound('Wiki space not found');
      spaces = [match];
    } else {
      spaces = await listReadableWikiSpaces(wsId, viewer);
    }
    return wikiJson({
      hits: await searchWikiPages(spaces, input.q, input.limit),
    });
  },
  (query) => {
    if (searchInput(query).space) notFound('Wiki space not found');
    return wikiJson({ hits: [] });
  }
);
