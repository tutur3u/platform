import { wikiJson, wikiSpaceRoute } from '@/lib/wiki/http';
import { wikiShareTokenSpaceRef } from '@/lib/wiki/share-token';

export const GET = wikiSpaceRoute('canManage', async ({ space }) => {
  const token = space.visibility === 'public' ? space.share_token : null;
  return wikiJson({
    has_share_link: token !== null,
    share_token:
      token && wikiShareTokenSpaceRef(token) === space.id ? token : null,
  });
});
