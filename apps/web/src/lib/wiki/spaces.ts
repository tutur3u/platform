import 'server-only';

import { randomBytes } from 'node:crypto';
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
} from './access';
import { type WikiSpaceRow, wikiDb } from './db';
import { WikiHttpError } from './http';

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
        viewer,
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
  { share_link, ...input }: WikiSpaceUpdate
) {
  const db = await wikiDb();
  const { data, error } = await db
    .from('wiki_spaces')
    .update({
      ...input,
      ...(share_link !== undefined && {
        share_token: share_link ? randomBytes(32).toString('base64url') : null,
      }),
      updated_at: new Date().toISOString(),
    })
    .eq('id', spaceId)
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

export async function archiveWikiSpace(spaceId: string) {
  const db = await wikiDb();
  const now = new Date().toISOString();
  const { error } = await db
    .from('wiki_spaces')
    .update({ archived_at: now, updated_at: now })
    .eq('id', spaceId)
    .is('archived_at', null);
  if (error) throw error;
}

export async function loadWikiDisplayNames(
  supabase: SupabaseClient<Database>,
  userIds: string[]
) {
  if (!userIds.length) return new Map<string, string | null>();
  const { data, error } = await supabase
    .from('user_private_details')
    .select('user_id, full_name')
    .in('user_id', userIds);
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
