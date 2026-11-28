import { wikiPageMoveSchema } from '@tuturuuu/wiki-core/source';
import { wikiBody, wikiJson } from '@/lib/wiki/http';
import { wikiPageRoute } from '@/lib/wiki/page-http';
import { moveWikiPage } from '@/lib/wiki/pages';

const moveStatuses: Readonly<Record<string, number>> = {
  moved: 200,
  conflict: 409,
  not_found: 404,
  path_taken: 409,
  parent_missing: 422,
  invalid: 422,
};

export const POST = wikiPageRoute(
  'canEdit',
  async ({ actorId, page, req, space }) => {
    const input = await wikiBody(wikiPageMoveSchema, req);
    const result = await moveWikiPage(
      space.id,
      page.id,
      input.to_path,
      input.base_revision,
      actorId
    );
    const status = moveStatuses[result.status];
    if (!status) throw new Error('Unknown wiki move status');
    return wikiJson(result, status);
  }
);
