import { readWorkspaceStorageObjectHead } from '@tuturuuu/storage-core/workspace-storage-head';
import {
  createWorkspaceStorageSignedReadUrl,
  createWorkspaceStorageUploadPayload,
  deleteWorkspaceStorageObjectByPath,
  getWorkspaceStorageObjectMetadataForProvider,
  resolveWorkspaceStorageProvider,
  WorkspaceStorageError,
} from '@tuturuuu/storage-core/workspace-storage-provider';
import {
  MESSAGE_LIMITS,
  MESSAGE_MEDIA_TYPES,
  type MessageMediaKind,
} from '@tuturuuu/users-core/lib/message-content';
import { z } from 'zod';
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
export const MESSAGE_MEDIA_SECONDS = 60 * 60;

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
};
const HEAD_BYTES = 12;
const latin = (head: Uint8Array, from: number, to: number) =>
  String.fromCharCode(...head.subarray(from, to));
/** Whether the file starts as its type says. */
const SIGNATURES: Record<string, (head: Uint8Array) => boolean> = {
  'image/jpeg': (head) =>
    head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff,
  'image/png': (head) => head[0] === 0x89 && latin(head, 1, 4) === 'PNG',
  'image/webp': (head) =>
    latin(head, 0, 4) === 'RIFF' && latin(head, 8, 12) === 'WEBP',
  'image/gif': (head) => latin(head, 0, 4) === 'GIF8',
  'video/mp4': (head) => latin(head, 4, 8) === 'ftyp',
  'video/quicktime': (head) =>
    ['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip'].includes(
      latin(head, 4, 8)
    ),
};

const id = z.uuid().transform((value) => value.toLowerCase());
const file = <K extends MessageMediaKind>(kind: K, limit: number) =>
  z.strictObject({
    kind: z.literal(kind),
    type: z.enum(MESSAGE_MEDIA_TYPES[kind] as readonly string[]),
    size: z.number().int().min(1).max(limit),
  });
const startBody = z.discriminatedUnion('kind', [
  file('image', MESSAGE_LIMITS.imageBytes),
  file('video', MESSAGE_LIMITS.videoBytes),
]);
const askedIds = z
  .string()
  .transform((value) => value.split(','))
  .pipe(
    z
      .array(id)
      .min(1)
      .max(MESSAGE_LIMITS.images + MESSAGE_LIMITS.videos)
  );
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
    const results = await Promise.allSettled(
      files.map(({ path }) => deleteWorkspaceStorageObjectByPath(wsId, path))
    );
    const gone = files.filter((_, i) => results[i]?.status === 'fulfilled');
    if (gone.length < files.length) {
      console.error('Message files were not deleted', {
        count: files.length - gone.length,
        wsId,
      });
    }
    if (gone.length === 0) return;
    await call('staff_parent_portal_forget_media', {
      p_ids: gone.map((entry) => entry.id),
    });
  };

  try {
    if (action.type === 'read') {
      const ids = askedIds.safeParse(query.get('ids'));
      if (!ids.success) return invalid();
      const { error, media } = await look(ids.data);
      if (error) return refuse(error);
      return reply({
        media: await Promise.all(
          media
            .filter(({ ready }) => ready)
            .map(async ({ id: mediaId, path, mime }) => ({
              id: mediaId,
              url: await signMessageMedia(wsId, path, mime),
            }))
        ),
      });
    }

    if (action.type === 'start') {
      const body = startBody.safeParse(
        await request.json().catch(() => undefined)
      );
      if (!body.success) return invalid();
      const { kind, size, type } = body.data;
      const mediaId = crypto.randomUUID();
      const name = `${mediaId}.${EXTENSIONS[type]}`;
      const { data, error } = await call('staff_parent_portal_start_media', {
        p_actor: user.id,
        p_id: mediaId,
        p_kind: kind,
        p_path: `${FOLDER}/${name}`,
        p_mime: type,
        p_size: size,
      });
      if (error) return refuse(error);
      await discard(started.parse(data).stale);
      const upload = await createWorkspaceStorageUploadPayload(wsId, name, {
        path: FOLDER,
        contentType: type,
        size,
        upsert: false,
      });
      return reply(
        {
          id: mediaId,
          signedUrl: upload.signedUrl,
          token: upload.token ?? null,
          contentType: type,
        },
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
      const { provider } = await resolveWorkspaceStorageProvider(wsId);
      const held = await getWorkspaceStorageObjectMetadataForProvider(
        wsId,
        provider,
        entry.path
      );
      const matches =
        held.size === entry.size &&
        held.contentType === entry.mime &&
        SIGNATURES[entry.mime]?.(
          await readWorkspaceStorageObjectHead(wsId, entry.path, HEAD_BYTES)
        );
      if (!matches) {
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
      url: await signMessageMedia(wsId, entry.path, entry.mime),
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

/** A link to a checked file that stops working after an hour. */
export const signMessageMedia = (
  wsId: string,
  path: string,
  contentType?: string
) =>
  createWorkspaceStorageSignedReadUrl(wsId, path, {
    contentType,
    expiresIn: MESSAGE_MEDIA_SECONDS,
  });

const invalid = () => reply({ error: 'invalid_request' }, 400);

const refuse = (error: NonNullable<RpcError>) =>
  error.code === '54000'
    ? reply({ error: 'media_limit', code: 'media_limit' }, 429)
    : fail(error);
