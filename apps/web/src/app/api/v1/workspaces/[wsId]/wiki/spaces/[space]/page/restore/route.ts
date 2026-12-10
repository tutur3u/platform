import { wikiPageRestoreSchema } from '@tuturuuu/wiki-core/source';
import { z } from 'zod';
import { notFound, wikiBody, wikiPutResponse } from '@/lib/wiki/http';
import { wikiPageRoute } from '@/lib/wiki/page-http';
import { getWikiRevision, putWikiPage } from '@/lib/wiki/pages';

const restoreRequestSchema = wikiPageRestoreSchema.extend({
  require_live: z.literal(true).optional(),
  expected_page_id: z.uuid().optional(),
});

export const POST = wikiPageRoute(
  'canEdit',
  async ({ actorId, page, req, space }) => {
    const input = await wikiBody(restoreRequestSchema, req);
    const expectedId = input.expected_page_id;
    const checkLive = input.require_live || expectedId !== undefined;
    if (expectedId !== undefined && page.id !== expectedId) {
      const refusal = {
        status: 'conflict',
        reason: 'page_mismatch',
        path: page.path,
        page_id: page.id,
        revision: page.revision,
      } as const;
      return wikiPutResponse(refusal);
    }
    const revision = await getWikiRevision(space.id, page.id, input.revision);
    if (!revision) notFound('Wiki revision not found');
    const result = await putWikiPage(
      space,
      {
        path: page.path,
        title: revision.title,
        body: revision.body_md,
        icon: page.icon,
        base_revision: input.base_revision,
        message: `Restored revision ${input.revision}`,
      },
      actorId,
      checkLive ? { requireLivePageId: expectedId ?? page.id } : undefined
    );
    const response =
      checkLive && result.status === 'conflict' && !('reason' in result)
        ? { ...result, reason: 'revision_mismatch' as const }
        : result;
    return wikiPutResponse(response);
  }
);
