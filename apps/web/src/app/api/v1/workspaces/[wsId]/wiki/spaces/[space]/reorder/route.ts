import { wikiPageReorderSchema } from '@tuturuuu/wiki-core/source';
import { wikiBody, wikiSpaceRoute } from '@/lib/wiki/http';
import { reorderWikiPages } from '@/lib/wiki/pages';

export const POST = wikiSpaceRoute('canEdit', async ({ space, req }) => {
  const { positions } = await wikiBody(wikiPageReorderSchema, req);
  await reorderWikiPages(space.id, positions);
  return new Response(null, { status: 204 });
});
