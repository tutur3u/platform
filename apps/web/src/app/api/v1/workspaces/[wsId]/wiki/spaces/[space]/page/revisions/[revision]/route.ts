import { z } from 'zod';
import { notFound, wikiInput, wikiJson } from '@/lib/wiki/http';
import { wikiPageRoute } from '@/lib/wiki/page-http';
import { getWikiRevision } from '@/lib/wiki/pages';

export const GET = wikiPageRoute<{
  wsId: string;
  space: string;
  revision: string;
}>('canRead', async ({ page, space }, params) => {
  const number = wikiInput(
    z.coerce.number().int().min(1).max(2_147_483_647),
    params.revision
  );
  const revision = await getWikiRevision(space.id, page.id, number);
  if (!revision) notFound('Wiki revision not found');
  return wikiJson({ revision });
});
