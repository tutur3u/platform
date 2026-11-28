import { wikiJson } from '@/lib/wiki/http';
import { wikiPageRoute } from '@/lib/wiki/page-http';
import { listWikiRevisions } from '@/lib/wiki/pages';

export const GET = wikiPageRoute('canRead', async ({ page, space }) =>
  wikiJson({ revisions: await listWikiRevisions(space.id, page.id) })
);
