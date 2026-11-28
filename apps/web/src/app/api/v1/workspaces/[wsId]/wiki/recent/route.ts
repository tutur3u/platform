import { wikiJson, wikiRoute } from '@/lib/wiki/http';
import { listRecentWikiPages } from '@/lib/wiki/search';
import { listReadableWikiSpaces } from '@/lib/wiki/spaces';

export const GET = wikiRoute(
  async ({ viewer, wsId }) => {
    const readable = await listReadableWikiSpaces(wsId, viewer);
    return wikiJson({ pages: await listRecentWikiPages(readable) });
  },
  () => wikiJson({ pages: [] })
);
