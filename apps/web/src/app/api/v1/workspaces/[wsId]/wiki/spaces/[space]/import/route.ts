import {
  MAX_WIKI_IMPORT_BYTES,
  wikiImportSchema,
} from '@tuturuuu/wiki-core/source';
import { wikiBody, wikiJson, wikiSpaceRoute } from '@/lib/wiki/http';
import { importWikiPages } from '@/lib/wiki/import';

export const POST = wikiSpaceRoute('canEdit', async ({ actorId, req, space }) =>
  wikiJson(
    await importWikiPages(
      space,
      await wikiBody(wikiImportSchema, req, MAX_WIKI_IMPORT_BYTES),
      actorId
    )
  )
);
