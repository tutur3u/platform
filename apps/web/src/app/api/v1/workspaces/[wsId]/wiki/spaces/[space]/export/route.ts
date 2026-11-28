import { wikiSourcePathSchema } from '@tuturuuu/wiki-core/source/schemas';
import { exportWikiMarkdownFiles } from '@/lib/wiki/export';
import {
  WikiHttpError,
  wikiInput,
  wikiJson,
  wikiSpaceRoute,
} from '@/lib/wiki/http';

export const GET = wikiSpaceRoute('canRead', async ({ query, space }) => {
  const format = query.get('format') ?? 'json';
  if (format !== 'json') throw new WikiHttpError(400, 'Expected format=json');
  const cursor = query.has('cursor')
    ? wikiInput(wikiSourcePathSchema, query.get('cursor'))
    : undefined;
  return wikiJson(await exportWikiMarkdownFiles(space.id, cursor));
});
