import {
  MAX_WIKI_IMPORT_BYTES,
  wikiImportSchema,
} from '@tuturuuu/wiki-core/source';
import { wikiBody, wikiJson, wikiSpaceRoute } from '@/lib/wiki/http';
import { importWikiPages } from '@/lib/wiki/import';

import { authorizePublicWikiImport } from '@/lib/wiki/public-import';

export const POST = wikiSpaceRoute(
  'canEdit',
  async ({ actorId, req, space }) => {
    const request = await wikiBody(
      wikiImportSchema,
      req,
      MAX_WIKI_IMPORT_BYTES
    );
    const input = await authorizePublicWikiImport(space, request);
    return wikiJson(await importWikiPages(space, input, actorId));
  }
);
