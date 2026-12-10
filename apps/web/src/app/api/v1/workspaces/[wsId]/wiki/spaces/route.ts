import { wikiSpaceCreateSchema } from '@tuturuuu/wiki-core/source';
import {
  notFound,
  wikiBody,
  WikiHttpError,
  wikiJson,
  wikiRoute,
} from '@/lib/wiki/http';
import {
  holdsManageDocumentsByGrant,
  isPublicDocsSpace,
} from '@/lib/wiki/publish-grant';
import {
  countWikiPages,
  createWikiSpace,
  listReadableWikiSpaces,
  wikiSpaceSummary,
} from '@/lib/wiki/spaces';

export const GET = wikiRoute(
  async ({ wsId, viewer }) => {
    const readable = await listReadableWikiSpaces(wsId, viewer);
    const spaces = [];
    for (const entry of readable) {
      spaces.push({
        ...wikiSpaceSummary(entry),
        page_count: await countWikiPages(entry.space.id),
      });
    }
    return wikiJson({ spaces });
  },
  () => wikiJson({ spaces: [] })
);

export const POST = wikiRoute(async ({ wsId, actorId, viewer, req }) => {
  if (!viewer.workspaceMember) notFound('Wiki space not found');
  if (!viewer.canManageDocuments) throw new WikiHttpError(403, 'Forbidden');
  const input = await wikiBody(wikiSpaceCreateSchema, req);
  if (
    isPublicDocsSpace(wsId, input.slug) &&
    !(await holdsManageDocumentsByGrant(wsId, actorId))
  )
    throw new WikiHttpError(403, 'Forbidden');
  return wikiJson({ space: await createWikiSpace(wsId, actorId, input) }, 201);
});
