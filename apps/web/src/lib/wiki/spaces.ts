import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@tuturuuu/types/db';
import type {
  WikiSpaceAccess,
  WikiSpaceCreate,
  WikiSpaceRole,
  WikiSpaceSummary,
  WikiSpaceUpdate,
} from '@tuturuuu/wiki-core/source';
import {
  loadWikiSpaceRoles,
  type WikiWorkspaceViewer,
  wikiSpaceAccessFor,
  withPublishGrant,
} from './access';
import { type WikiSpaceRow, wikiDb } from './db';
import { WikiHttpError } from './http';
import { wikiDisplayNameScope } from './name-scope';
import { createWikiShareToken } from './share-token';

export interface ReadableWikiSpace {
  space: WikiSpaceRow;
  access: WikiSpaceAccess;
}

export async function listReadableWikiSpaces(
  wsId: string,
  viewer: WikiWorkspaceViewer
): Promise<ReadableWikiSpace[]> {
  const db = await wikiDb();
  const readable: ReadableWikiSpace[] = [];
  const batchSize = 100;
  for (let offset = 0; ; offset += batchSize) {
    const { data: spaces, error } = await db
      .from('wiki_spaces')
      .select('*')
      .eq('ws_id', wsId)
      .is('archived_at', null)
      .order('slug')
      .range(offset, offset + batchSize - 1);
    if (error) throw error;
    const roles = await loadWikiSpaceRoles(
      viewer.userId,
      spaces.map((space) => space.id)
    );
    for (const space of spaces) {
      const access = wikiSpaceAccessFor(
        space,
        await withPublishGrant(viewer, space),
        roles.get(space.id) ?? null
      );
      if (access.canRead) readable.push({ space, access });
    }
    if (spaces.length < batchSize) return readable;
  }
}

export function wikiSpaceSummary({
  space,
  access,
}: ReadableWikiSpace): WikiSpaceSummary {
  return {
    id: space.id,
    ws_id: space.ws_id,
    slug: space.slug,
    title: space.title,
    description: space.description,
    icon: space.icon,
    visibility: space.visibility,
    has_share_link: space.share_token !== null,
    updated_at: space.updated_at,
    access,
  };
}

export async function countWikiPages(spaceId: string) {
  const db = await wikiDb();
  const { count, error } = await db
    .from('wiki_pages')
    .select('id', { count: 'exact', head: true })
    .eq('space_id', spaceId)
    .is('archived_at', null);
  if (error) throw error;
  return count ?? 0;
}

export async function createWikiSpace(
  wsId: string,
  actorId: string,
  input: WikiSpaceCreate
) {
  const db = await wikiDb();
  const { data, error } = await db
    .from('wiki_spaces')
    .insert({ ...input, ws_id: wsId, created_by: actorId })
    .select('*')
    .single();
  if (error?.code === '23505')
    throw new WikiHttpError(409, 'Wiki space slug is taken');
  if (error) throw error;
  return wikiSpaceSummary({
    space: data,
    access: { canRead: true, canEdit: true, canManage: true },
  });
}

export async function updateWikiSpace(
  spaceId: string,
  { share_link, share_link_if_missing, ...input }: WikiSpaceUpdate
) {
  const leavingPublic =
    input.visibility !== undefined && input.visibility !== 'public';
  if (share_link && leavingPublic)
    throw new WikiHttpError(
      422,
      'Public visibility is required to issue a Wiki share link'
    );

  const db = await wikiDb();
  const update = db
    .from('wiki_spaces')
    .update({
      ...input,
      ...((share_link !== undefined || leavingPublic) && {
        share_token: share_link ? createWikiShareToken(spaceId) : null,
      }),
      updated_at: new Date().toISOString(),
    })
    .eq('id', spaceId)
    .is('archived_at', null);
  // Bind link issuance to visibility in the same write as token rotation.
  if (share_link && input.visibility === undefined)
    update.eq('visibility', 'public');
  if (share_link_if_missing) update.is('share_token', null);

  const { data, error } = await update.select('*').maybeSingle();
  if (error) throw error;
  if (!data && share_link_if_missing) {
    const { data: existing, error: lookupError } = await db
      .from('wiki_spaces')
      .select('id')
      .eq('id', spaceId)
      .eq('visibility', 'public')
      .is('archived_at', null)
      .not('share_token', 'is', null)
      .maybeSingle();
    if (lookupError) throw lookupError;
    if (existing)
      throw new WikiHttpError(409, 'Wiki share link already exists');
  }
  if (!data) throw new WikiHttpError(409, 'Wiki space sharing state changed');
  return data;
}

export async function archiveWikiSpace(spaceId: string) {
  const db = await wikiDb();
  const now = new Date().toISOString();
  const { error } = await db
    .from('wiki_spaces')
    .update({ archived_at: now, updated_at: now, share_token: null })
    .eq('id', spaceId)
    .is('archived_at', null);
  if (error) throw error;
}

export async function loadWikiDisplayNames(
  supabase: SupabaseClient<Database>,
  userIds: string[]
) {
  if (!userIds.length) return new Map<string, string | null>();
  let ids = userIds;
  const scope = wikiDisplayNameScope(supabase);
  if (scope && !scope.actorIsMember) {
    ids = userIds.filter((id) => id === scope.actorId);
  } else if (scope) {
    const { data: members, error: memberError } = await supabase
      .from('workspace_members')
      .select('user_id')
      .eq('ws_id', scope.wsId)
      .in('user_id', userIds);
    if (memberError) throw memberError;
    const allowed = new Set(members.map((member) => member.user_id));
    ids = userIds.filter((id) => allowed.has(id));
  }
  if (!ids.length) return new Map<string, string | null>();
  const { data, error } = await supabase
    .from('user_private_details')
    .select('user_id, full_name')
    .in('user_id', ids);
  if (error) throw error;
  return new Map(data.map((profile) => [profile.user_id, profile.full_name]));
}

export async function listWikiMembers(
  spaceId: string,
  supabase: SupabaseClient<Database>
) {
  const db = await wikiDb();
  const { data, error } = await db
    .from('wiki_space_members')
    .select('user_id, role')
    .eq('space_id', spaceId)
    .order('user_id');
  if (error) throw error;
  const names = await loadWikiDisplayNames(
    supabase,
    data.map((entry) => entry.user_id)
  );
  return data.map((entry) => ({
    ...entry,
    name: names.get(entry.user_id) ?? null,
  }));
}

export async function putWikiMember(
  spaceId: string,
  actorId: string,
  input: { user_id: string; role: WikiSpaceRole }
) {
  const db = await wikiDb();
  const { data, error } = await db
    .from('wiki_space_members')
    .upsert({ ...input, space_id: spaceId, added_by: actorId })
    .select('user_id, role')
    .single();
  if (error?.code === '23503')
    throw new WikiHttpError(422, 'Unknown wiki member');
  if (error) throw error;
  return data;
}

export async function deleteWikiMember(spaceId: string, userId: string) {
  const db = await wikiDb();
  const { error } = await db
    .from('wiki_space_members')
    .delete()
    .eq('space_id', spaceId)
    .eq('user_id', userId);
  if (error) throw error;
}
