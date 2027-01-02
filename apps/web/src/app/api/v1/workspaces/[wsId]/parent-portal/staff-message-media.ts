import { WorkspaceStorageError } from '@tuturuuu/storage-core/workspace-storage-provider';
import { z } from 'zod';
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
import { messageAccess } from './staff-announcements';
import {
  defaultRpc,
  fail,
  type RpcError,
  reply,
  STAFF_PARENT_PORTAL_PARTNER,
  type StaffRpc,
} from './staff-parent-portal';

/** Only this API signs or deletes files in this folder. */
const FOLDER = '.tuturuuu/parent-messages';

const started = z.strictObject({
  stale: z.array(z.strictObject({ id: z.uuid(), path: z.string() })),
});
const stored = z.strictObject({
  media: z.array(
    z.strictObject({
      id: z.uuid(),
      kind: z.enum(['image', 'video']),
      path: z.string().startsWith(`${FOLDER}/`),
      mime: z.string(),
      size: z.number(),
      ready: z.boolean(),
    })
  ),
});

export type StaffMediaAction =
  /** A link to upload one file to. */
  | { type: 'start' }
  /** The file is uploaded: check it, so messages can show it. */
  | { type: 'finish'; mediaId: string }
  /** Links to see the files of a message. */
  | { type: 'read' };

/**
 * Images and videos of messages. The browser uploads straight to the
 * workspace's storage; a message can show a file only after its size, type and
 * first bytes were checked here. Needs the same access as messages.
 */
export async function handleStaffMessageMedia(
  request: Request,
  user: { id: string; email?: string | null },
  rawWsId: string,
  action: StaffMediaAction,
  rpcFactory: () => Promise<StaffRpc> = defaultRpc
) {
  const access = await messageAccess(request, user, rawWsId);
  if (access instanceof Response) return access;
  const { wsId } = access;
  const query = new URL(request.url).searchParams;
  if (query.size !== (action.type === 'read' ? 1 : 0)) return invalid();
  const rpc = await rpcFactory();
  const call = (fn: string, args: Record<string, unknown>) =>
    rpc(fn, { p_partner: STAFF_PARENT_PORTAL_PARTNER, p_ws_id: wsId, ...args });
  const look = async (ids: string[]) => {
    const { data, error } = await call('staff_parent_portal_read_media', {
      p_ids: ids,
    });
    return error ? { error } : { media: stored.parse(data).media };
  };
  /** Deletes stored files, and only then their rows. */
  const discard = async (files: { id: string; path: string }[]) => {
    const gone = await deleteMediaFiles(wsId, files);
    if (gone.length === 0) return;
    await call('staff_parent_portal_forget_media', { p_ids: gone });
  };

  try {
    if (action.type === 'read') {
      const ids = askedMediaIds.safeParse(query.get('ids'));
      if (!ids.success) return invalid();
      const { error, media } = await look(ids.data);
      if (error) return refuse(error);
      return reply({
        media: await Promise.all(
          media
            .filter(({ ready }) => ready)
            .map(async ({ id: mediaId, path, mime }) => ({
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
      const mediaId = crypto.randomUUID();
      const { data, error } = await call('staff_parent_portal_start_media', {
        p_actor: user.id,
        p_id: mediaId,
        p_kind: kind,
        p_path: `${FOLDER}/${mediaName(mediaId, type)}`,
        p_mime: type,
        p_size: size,
      });
      if (error) return refuse(error);
      await discard(started.parse(data).stale);
      return reply(
        await startMediaUpload(wsId, FOLDER, { id: mediaId, size, type }),
        201
      );
    }

    const mediaId = id.safeParse(action.mediaId);
    if (!mediaId.success) return reply({ error: 'not_found' }, 404);
    const { error, media } = await look([mediaId.data]);
    if (error) return refuse(error);
    const [entry] = media;
    if (!entry) return reply({ error: 'not_found' }, 404);
    if (!entry.ready) {
      if (!(await isMediaAsPromised(wsId, entry))) {
        await discard([entry]);
        return reply({ error: 'media_invalid', code: 'media_invalid' }, 400);
      }
      const finished = await call('staff_parent_portal_finish_media', {
        p_id: entry.id,
      });
      if (finished.error) return refuse(finished.error);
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
    console.error('Message file request failed', {
      action: action.type,
      name: error instanceof Error ? error.name : 'unknown',
      wsId,
    });
    return fail(null);
  }
}

const invalid = () => reply({ error: 'invalid_request' }, 400);

const refuse = (error: NonNullable<RpcError>) =>
  error.code === '54000'
    ? reply({ error: 'media_limit', code: 'media_limit' }, 429)
    : fail(error);
