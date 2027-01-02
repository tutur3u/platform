import { readWorkspaceStorageObjectHead } from '@tuturuuu/storage-core/workspace-storage-head';
import {
  createWorkspaceStorageSignedReadUrl,
  createWorkspaceStorageUploadPayload,
  deleteWorkspaceStorageObjectByPath,
  getWorkspaceStorageObjectMetadataForProvider,
  resolveWorkspaceStorageProvider,
} from '@tuturuuu/storage-core/workspace-storage-provider';
import {
  MESSAGE_LIMITS,
  MESSAGE_MEDIA_TYPES,
  type MessageMediaKind,
} from '@tuturuuu/users-core/lib/message-content';
import { z } from 'zod';

/**
 * Images and videos placed in formatted text, and files handed in as homework.
 * The browser or the parent app uploads straight to
 * the workspace's private storage, so each file is checked before it is shown.
 */

export const MEDIA_LINK_SECONDS = 60 * 60;

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'audio/mp4': 'm4a',
  'application/pdf': 'pdf',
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
  'audio/mp4': (head) => latin(head, 4, 8) === 'ftyp',
  'application/pdf': (head) => latin(head, 0, 5) === '%PDF-',
  'video/quicktime': (head) =>
    ['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip'].includes(
      latin(head, 4, 8)
    ),
};

export const mediaId = z.uuid().transform((value) => value.toLowerCase());
const file = <K extends MessageMediaKind>(kind: K, limit: number) =>
  z.strictObject({
    kind: z.literal(kind),
    type: z.enum(MESSAGE_MEDIA_TYPES[kind] as readonly string[]),
    size: z.number().int().min(1).max(limit),
  });
/** The file a browser asks to upload. */
export const mediaUpload = z.discriminatedUnion('kind', [
  file('image', MESSAGE_LIMITS.imageBytes),
  file('video', MESSAGE_LIMITS.videoBytes),
]);
/** The files of one text, as a comma separated list. */
export const askedMediaIds = z
  .string()
  .transform((value) => value.split(','))
  .pipe(
    z
      .array(mediaId)
      .min(1)
      .max(MESSAGE_LIMITS.images + MESSAGE_LIMITS.videos)
  );

export const mediaName = (id: string, type: string) =>
  `${id}.${EXTENSIONS[type]}`;

/** What the browser needs to upload one file. */
export async function startMediaUpload(
  wsId: string,
  folder: string,
  { id, size, type }: { id: string; size: number; type: string }
) {
  const upload = await createWorkspaceStorageUploadPayload(
    wsId,
    mediaName(id, type),
    { path: folder, contentType: type, size, upsert: false }
  );
  return {
    id,
    signedUrl: upload.signedUrl,
    token: upload.token ?? null,
    contentType: type,
  };
}

/** Whether the stored file is what the browser said it would upload. */
export async function isMediaAsPromised(
  wsId: string,
  { mime, path, size }: { mime: string; path: string; size: number }
) {
  const { provider } = await resolveWorkspaceStorageProvider(wsId);
  const held = await getWorkspaceStorageObjectMetadataForProvider(
    wsId,
    provider,
    path
  );
  return (
    held.size === size &&
    held.contentType === mime &&
    SIGNATURES[mime]?.(
      await readWorkspaceStorageObjectHead(wsId, path, HEAD_BYTES)
    ) === true
  );
}

/** Deletes stored files and answers the IDs of those that are gone. */
export async function deleteMediaFiles(
  wsId: string,
  files: { id: string; path: string }[]
) {
  const results = await Promise.allSettled(
    files.map(({ path }) => deleteWorkspaceStorageObjectByPath(wsId, path))
  );
  const gone = files.filter((_, i) => results[i]?.status === 'fulfilled');
  if (gone.length < files.length) {
    console.error('Media files were not deleted', {
      count: files.length - gone.length,
      wsId,
    });
  }
  return gone.map(({ id }) => id);
}

/** A link to a checked file that stops working after an hour. */
export const signMedia = (wsId: string, path: string, contentType?: string) =>
  createWorkspaceStorageSignedReadUrl(wsId, path, {
    contentType,
    expiresIn: MEDIA_LINK_SECONDS,
  });
