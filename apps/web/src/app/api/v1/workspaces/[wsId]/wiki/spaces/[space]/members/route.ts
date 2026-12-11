import { wikiSpaceMemberSchema } from '@tuturuuu/wiki-core/source';
import { z } from 'zod';
import {
  wikiBody,
  WikiHttpError,
  wikiInput,
  wikiJson,
  type WikiSpaceRequest,
  wikiSpaceRoute,
} from '@/lib/wiki/http';
import {
  holdsManageDocumentsByGrant,
  isPublicDocsSpace,
} from '@/lib/wiki/publish-grant';
import {
  deleteWikiMember,
  listWikiMembers,
  putWikiMember,
} from '@/lib/wiki/spaces';

async function authorizePublicationMembership({
  actorId,
  space,
  spaceRole,
  viewer,
}: WikiSpaceRequest) {
  const managed = isPublicDocsSpace(space.ws_id, space.slug);
  if (
    managed &&
    (!viewer.workspaceMember ||
      (spaceRole !== 'admin' &&
        !(await holdsManageDocumentsByGrant(space.ws_id, actorId, true))))
  )
    throw new WikiHttpError(403, 'Forbidden');
  return managed;
}

function logPublicationMembership(
  action: 'grant' | 'remove',
  { actorId, space }: WikiSpaceRequest,
  userId: string,
  role?: string
) {
  console.info('Public Wiki member role changed', {
    action,
    actorId,
    spaceId: space.id,
    userId,
    role,
    at: new Date().toISOString(),
  });
}

export const GET = wikiSpaceRoute('canManage', async ({ space, supabase }) =>
  wikiJson({ members: await listWikiMembers(space.id, supabase) })
);

export const PUT = wikiSpaceRoute('canManage', async (context) => {
  const managed = await authorizePublicationMembership(context);
  const { space, actorId, req } = context;
  const member = await putWikiMember(
    space.id,
    actorId,
    await wikiBody(wikiSpaceMemberSchema, req)
  );
  if (managed)
    logPublicationMembership('grant', context, member.user_id, member.role);
  return wikiJson({ member });
});

export const DELETE = wikiSpaceRoute('canManage', async (context) => {
  const managed = await authorizePublicationMembership(context);
  const { space, query, req } = context;
  const userId = query.has('user_id')
    ? wikiInput(z.uuid(), query.get('user_id'))
    : (await wikiBody(wikiSpaceMemberSchema.pick({ user_id: true }), req))
        .user_id;
  await deleteWikiMember(space.id, userId);
  if (managed) logPublicationMembership('remove', context, userId);
  return new Response(null, { status: 204 });
});
