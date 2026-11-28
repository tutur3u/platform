import { wikiJson } from '@/lib/wiki/http';
import { wikiPageRoute } from '@/lib/wiki/page-http';
import { archiveWikiPage } from '@/lib/wiki/pages';

export const POST = wikiPageRoute('canEdit', async ({ actorId, page, space }) =>
  wikiJson({ archived: await archiveWikiPage(space.id, page.path, actorId) })
);
