import 'server-only';

import { wikiDb } from './db';

const batchSize = 250;

export async function previewWikiArchive(
  spaceId: string,
  path: string,
  cursor?: string
) {
  const db = await wikiDb();
  const query = db
    .from('wiki_pages')
    .select('path')
    .eq('space_id', spaceId)
    .is('archived_at', null)
    .or(`path.eq.${path},path.like.${path}/%`)
    .order('path')
    .limit(batchSize + 1);
  const { data, error } = await (cursor ? query.gt('path', cursor) : query);
  if (error) throw error;
  const paths = data.slice(0, batchSize).map((page) => page.path);
  return {
    paths,
    next_cursor: data.length > batchSize ? (paths.at(-1) ?? null) : null,
  };
}
