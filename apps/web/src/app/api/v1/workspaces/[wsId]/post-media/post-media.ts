import { WorkspaceStorageError } from '@tuturuuu/storage-core/workspace-storage-provider';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { CONTACTS_EDUCATION_EXTRAS } from '@tuturuuu/users-core/lib/education-extras';
import { getPermissions } from '@tuturuuu/utils/workspace-helper';
import { NextResponse } from 'next/server';
import {
  askedMediaIds,
  deleteMediaFiles,
  isMediaAsPromised,
  mediaId as id,
  mediaName,
  mediaUpload,
  signMedia,
  startMediaUpload,
} from '@/lib/rich-media/files';

/** Only this API and the emails of posts sign files in this folder. */
const FOLDER = '.tuturuuu/class-posts';
const UNUSED_LIMIT = 300;
const UNUSED_MS = 2 * 24 * 60 * 60_000;

export type PostMediaAction =
  /** A link to upload one file to. */
  | { type: 'start' }
  /** The file is uploaded: check it, so posts can show it. */
  | { type: 'finish'; mediaId: string }
  /** Links to see the files of a post. */
  | { type: 'read' };

const reply = (body: unknown, status = 200) =>
  NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store' },
  });
const invalid = () => reply({ error: 'invalid_request' }, 400);

/**
 * Images and videos of class posts and their homework. Reading needs to see
 * posts or to approve them; adding needs to create or edit posts.
 */
export async function handlePostMedia(
  request: Request,
  user: { id: string; email?: string | null },
  rawWsId: string,
  action: PostMediaAction
) {
  if (!CONTACTS_EDUCATION_EXTRAS) return reply({ error: 'not_found' }, 404);
  const permissions = await getPermissions({
    wsId: rawWsId,
    user: { id: user.id, email: user.email ?? null },
    request,
  });
  if (!permissions) return reply({ error: 'not_found' }, 404);
  const allowed =
    action.type === 'read'
      ? (['view_user_groups_posts', 'approve_posts'] as const)
      : (['create_user_groups_posts', 'update_user_groups_posts'] as const);
  if (!allowed.some((name) => permissions.containsPermission(name))) {
    return reply({ error: 'forbidden' }, 403);
  }
  const { wsId } = permissions;
  const query = new URL(request.url).searchParams;
  if (query.size !== (action.type === 'read' ? 1 : 0)) return invalid();

  const db = (await createAdminClient({ noCookie: true })).schema('private');
  const files = () => db.from('user_group_post_media');
  /** Deletes stored files, and only then their rows. */
  const discard = async (entries: { id: string; path: string }[]) => {
    const gone = await deleteMediaFiles(wsId, entries);
    if (gone.length === 0) return;
    const { error } = await files()
      .delete()
      .eq('ws_id', wsId)
      .in('id', gone)
      .is('used_at', null);
    if (error) throw error;
  };

  try {
    if (action.type === 'read') {
      const ids = askedMediaIds.safeParse(query.get('ids'));
      if (!ids.success) return invalid();
      const { data, error } = await files()
        .select('id, path, mime')
        .eq('ws_id', wsId)
        .in('id', ids.data)
        .not('ready_at', 'is', null)
        .is('removing_at', null);
      if (error) throw error;
      return reply({
        media: await Promise.all(
          data.map(async ({ id: mediaId, mime, path }) => ({
            id: mediaId,
            url: await signMedia(wsId, path, mime),
          }))
        ),
      });
    }

    if (action.type === 'start') {
      const body = mediaUpload.safeParse(
        await request.json().catch(() => undefined)
      );
      if (!body.success) return invalid();
      const { kind, size, type } = body.data;
      const unused = await files()
        .select('id', { count: 'exact', head: true })
        .eq('ws_id', wsId)
        .is('used_at', null);
      if (unused.error) throw unused.error;

      // Files no post was saved with go away after two days.
      const old = await files()
        .select('id')
        .eq('ws_id', wsId)
        .is('used_at', null)
        .lt('created_at', new Date(Date.now() - UNUSED_MS).toISOString())
        .order('created_at')
        .limit(20);
      if (old.error) throw old.error;
      if (old.data.length > 0) {
        const stale = await files()
          .update({ removing_at: new Date().toISOString() })
          .in(
            'id',
            old.data.map((entry) => entry.id)
          )
          .is('used_at', null)
          .select('id, path');
        if (stale.error) throw stale.error;
        await discard(stale.data);
      }
      if ((unused.count ?? 0) - old.data.length >= UNUSED_LIMIT) {
        return reply({ error: 'media_limit', code: 'media_limit' }, 429);
      }

      const mediaId = crypto.randomUUID();
      const { error } = await files().insert({
        id: mediaId,
        ws_id: wsId,
        kind,
        path: `${FOLDER}/${mediaName(mediaId, type)}`,
        mime: type,
        size_bytes: size,
        uploaded_by: user.id,
      });
      if (error) throw error;
      return reply(
        await startMediaUpload(wsId, FOLDER, { id: mediaId, size, type }),
        201
      );
    }

    const mediaId = id.safeParse(action.mediaId);
    if (!mediaId.success) return reply({ error: 'not_found' }, 404);
    const { data: entry, error } = await files()
      .select('id, path, mime, size_bytes, ready_at')
      .eq('ws_id', wsId)
      .eq('id', mediaId.data)
      .is('removing_at', null)
      .maybeSingle();
    if (error) throw error;
    if (!entry) return reply({ error: 'not_found' }, 404);
    if (!entry.ready_at) {
      if (
        !(await isMediaAsPromised(wsId, { ...entry, size: entry.size_bytes }))
      ) {
        await discard([entry]);
        return reply({ error: 'media_invalid', code: 'media_invalid' }, 400);
      }
      const ready = await files()
        .update({ ready_at: new Date().toISOString() })
        .eq('id', entry.id)
        .is('removing_at', null)
        .select('id');
      if (ready.error) throw ready.error;
      if (ready.data.length === 0) return reply({ error: 'not_found' }, 404);
    }
    return reply({
      id: entry.id,
      url: await signMedia(wsId, entry.path, entry.mime),
    });
  } catch (error) {
    if (error instanceof WorkspaceStorageError) {
      if (error.status === 413) {
        return reply({ error: 'storage_full', code: 'storage_full' }, 413);
      }
      if (error.status === 404) return reply({ error: 'not_found' }, 404);
    }
    console.error('Post file request failed', {
      action: action.type,
      name: error instanceof Error ? error.name : 'unknown',
      wsId,
    });
    return reply({ error: 'unavailable' }, 503);
  }
}
