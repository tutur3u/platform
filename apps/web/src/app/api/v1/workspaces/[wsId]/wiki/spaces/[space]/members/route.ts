import { wikiSpaceMemberSchema } from '@tuturuuu/wiki-core/source';
import { z } from 'zod';
import { wikiBody, wikiInput, wikiJson, wikiSpaceRoute } from '@/lib/wiki/http';
import {
  deleteWikiMember,
  listWikiMembers,
  putWikiMember,
} from '@/lib/wiki/spaces';

export const GET = wikiSpaceRoute('canManage', async ({ space, supabase }) =>
  wikiJson({ members: await listWikiMembers(space.id, supabase) })
);

export const PUT = wikiSpaceRoute(
  'canManage',
  async ({ space, actorId, req }) => {
    const member = await putWikiMember(
      space.id,
      actorId,
      await wikiBody(wikiSpaceMemberSchema, req)
    );
    return wikiJson({ member });
  }
);

export const DELETE = wikiSpaceRoute(
  'canManage',
  async ({ space, query, req }) => {
    const userId = query.has('user_id')
      ? wikiInput(z.uuid(), query.get('user_id'))
      : (await wikiBody(wikiSpaceMemberSchema.pick({ user_id: true }), req))
          .user_id;
    await deleteWikiMember(space.id, userId);
    return new Response(null, { status: 204 });
  }
);
