import { setWikiPageStar } from '@/lib/wiki/activity';
import { wikiJson } from '@/lib/wiki/http';
import { wikiPageRoute } from '@/lib/wiki/page-http';

export const POST = wikiPageRoute('member', async ({ actorId, page }) => {
  await setWikiPageStar(actorId, page.id, true);
  return wikiJson({ starred: true });
});

export const DELETE = wikiPageRoute('member', async ({ actorId, page }) => {
  await setWikiPageStar(actorId, page.id, false);
  return wikiJson({ starred: false });
});
