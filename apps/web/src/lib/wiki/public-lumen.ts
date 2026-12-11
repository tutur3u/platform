import 'server-only';

import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { ROOT_LUMEN_SPACE_ID } from '@tuturuuu/wiki-core/source';
import { wikiDb } from './db';

/** Admit the pinned, actively shared Lumen space from the root workspace. */
export async function resolvePublicLumenSpace() {
  try {
    const db = await wikiDb();
    const { data, error } = await db
      .from('wiki_spaces')
      .select(
        'id, ws_id, slug, title, description, visibility, share_token, archived_at'
      )
      .eq('id', ROOT_LUMEN_SPACE_ID)
      .eq('ws_id', ROOT_WORKSPACE_ID)
      .eq('slug', 'lumen')
      .eq('visibility', 'public')
      .not('share_token', 'is', null)
      .is('archived_at', null)
      .maybeSingle();

    if (
      error ||
      !data ||
      data.id !== ROOT_LUMEN_SPACE_ID ||
      data.ws_id !== ROOT_WORKSPACE_ID ||
      data.slug !== 'lumen' ||
      data.visibility !== 'public' ||
      !data.share_token ||
      data.archived_at !== null
    )
      return null;
    const { id, slug, title, description } = data;
    return { id, slug, title, description };
  } catch {
    return null;
  }
}
