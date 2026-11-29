import { loadWikiAsset, wikiAssetHeaders } from '@/lib/wiki/assets';
import { wikiSpaceRoute } from '@/lib/wiki/http';

type Params = { wsId: string; space: string; sha256: string };

/** Serves a stored image after the space read check on every request. */
export const GET = wikiSpaceRoute<Params>(
  'canRead',
  async ({ wsId, space }, { sha256 }) => {
    const asset = await loadWikiAsset(wsId, space.id, sha256);
    return new Response(asset.bytes as Uint8Array<ArrayBuffer>, {
      headers: wikiAssetHeaders(sha256, asset),
    });
  }
);
