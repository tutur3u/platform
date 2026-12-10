import 'server-only';

import {
  stringifyWikiMarkdownFile,
  wikiExportFileName,
  wikiJsonByteLength,
} from '@tuturuuu/wiki-core/source';
import { wikiDb } from './db';

const MAX_EXPORT_PAGES = 200;
const MAX_EXPORT_BYTES = 10 * 1024 * 1024;
const BATCH_SIZE = 8;
const EMPTY_ENVELOPE_BYTES = wikiJsonByteLength({
  files: [],
  next_cursor: null,
});

export async function exportWikiMarkdownFiles(
  spaceId: string,
  cursor?: string
) {
  const db = await wikiDb();
  const files: { name: string; content: string }[] = [];
  let afterPath = cursor;
  let fileBytes = 0;
  for (;;) {
    const limit = Math.min(BATCH_SIZE, MAX_EXPORT_PAGES + 1 - files.length);
    const query = db
      .from('wiki_pages')
      .select('id, path, title, body_md, position, icon, revision')
      .eq('space_id', spaceId)
      .is('archived_at', null)
      .order('path')
      .limit(limit);
    const { data, error } = await (afterPath
      ? query.gt('path', afterPath)
      : query);
    if (error) throw error;

    for (const { id, body_md, ...page } of data) {
      if (files.length === MAX_EXPORT_PAGES) {
        return { files, next_cursor: afterPath! };
      }
      const file = {
        name: wikiExportFileName(page.path),
        content: stringifyWikiMarkdownFile({
          ...page,
          body: body_md,
          page_id: id,
        }),
      };
      const additionalBytes = wikiJsonByteLength(file) + (files.length ? 1 : 0);
      // Reserve the JSON envelope and the candidate's cursor in case another
      // file does not fit. Canonical page paths never need JSON escapes.
      const envelopeBytes =
        EMPTY_ENVELOPE_BYTES + Math.max(0, page.path.length - 2);
      if (fileBytes + additionalBytes + envelopeBytes > MAX_EXPORT_BYTES) {
        if (files.length === 0 || !afterPath)
          throw new Error('Wiki file exceeds export limit');
        return { files, next_cursor: afterPath };
      }
      files.push(file);
      fileBytes += additionalBytes;
      afterPath = page.path;
    }
    if (data.length < limit) return { files, next_cursor: null };
  }
}
