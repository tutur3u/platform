import { wikiJson, wikiRoute } from '@/lib/wiki/http';
import { listStarredWikiPages } from '@/lib/wiki/search';
import { listReadableWikiSpaces } from '@/lib/wiki/spaces';

export const GET = wikiRoute(
  async ({ actorId, viewer, wsId }) => {
    const readable = await listReadableWikiSpaces(wsId, viewer);
    return wikiJson({ pages: await listStarredWikiPages(readable, actorId) });
  },
  () => wikiJson({ pages: [] })
);
