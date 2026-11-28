import 'server-only';

import type { WikiPageRow } from './db';
import {
  notFound,
  wikiPath,
  wikiSpaceRoute,
  type WikiSpaceRequest,
} from './http';
import { getWikiPage } from './pages';

type PageParams = { wsId: string; space: string };

export function wikiPageRoute<Params extends PageParams = PageParams>(
  permission: 'canRead' | 'canEdit' | 'member',
  action: (
    context: WikiSpaceRequest & { page: WikiPageRow; redirectedFrom?: string },
    params: Params
  ) => Promise<Response>
) {
  return wikiSpaceRoute<Params>(permission, async (context, params) => {
    const result = await getWikiPage(context.space.id, wikiPath(context.query));
    if (!result || (permission === 'canEdit' && result.redirectedFrom))
      notFound();
    return action({ ...context, ...result }, params);
  });
}
