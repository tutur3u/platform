import { wikiSpaceUpdateSchema } from '@tuturuuu/wiki-core/source';
import { wikiBody, wikiJson, wikiSpaceRoute } from '@/lib/wiki/http';
import { listWikiPages } from '@/lib/wiki/pages';
import {
  archiveWikiSpace,
  updateWikiSpace,
  wikiSpaceSummary,
} from '@/lib/wiki/spaces';

export const GET = wikiSpaceRoute('canRead', async ({ space, access }) =>
  wikiJson({
    space: wikiSpaceSummary({ space, access }),
    pages: await listWikiPages(space.id),
  })
);

export const PATCH = wikiSpaceRoute(
  'canManage',
  async ({ space, access, req }) => {
    const input = await wikiBody(wikiSpaceUpdateSchema, req);
    const updated = await updateWikiSpace(space.id, input);
    return wikiJson({
      space: wikiSpaceSummary({ space: updated, access }),
      share_token: updated.share_token,
    });
  }
);

export const DELETE = wikiSpaceRoute('canManage', async ({ space }) => {
  await archiveWikiSpace(space.id);
  return new Response(null, { status: 204 });
});
