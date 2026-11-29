import { storeWikiAsset } from '@/lib/wiki/assets';
import { wikiJson, wikiSpaceRoute } from '@/lib/wiki/http';

/** Uploads one image (raw bytes in the body) for use in this space's pages. */
export const POST = wikiSpaceRoute('canEdit', async ({ wsId, space, req }) =>
  wikiJson(await storeWikiAsset(wsId, space, req), 201)
);
