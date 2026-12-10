import { wikiPageMoveSchema } from '@tuturuuu/wiki-core/source';
import { z } from 'zod';
import { wikiBody, wikiJson } from '@/lib/wiki/http';
import { wikiPageRoute } from '@/lib/wiki/page-http';
import { moveWikiPage } from '@/lib/wiki/pages';

const moveRequestSchema = wikiPageMoveSchema.extend({
  expected_page_id: z.uuid().optional(),
});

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
    const input = await wikiBody(moveRequestSchema, req);
    const expectedId = input.expected_page_id;
    if (expectedId !== undefined && page.id !== expectedId)
      return wikiJson(
        {
          status: 'conflict',
          reason: 'page_mismatch',
          path: page.path,
          message: 'Wiki move refused (page_mismatch)',
        },
        409
      );
    const result = await moveWikiPage(
      space.id,
      expectedId ?? page.id,
      input.to_path,
      input.base_revision,
      actorId
    );
    const status = moveStatuses[result.status];
    if (!status) throw new Error('Unknown wiki move status');
    return wikiJson(
      expectedId !== undefined && status !== 200
        ? {
            ...result,
            reason: result.status,
            message: `Wiki move refused (${result.status})`,
          }
        : result,
      status
    );
  }
);
