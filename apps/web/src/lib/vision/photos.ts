import 'server-only';

import { createHash, randomBytes } from 'node:crypto';
import { getWorkspaceStorageOverviewForProvider } from '@tuturuuu/storage-core/workspace-storage-provider';
import { resolveWorkspaceStorageConfig } from '@tuturuuu/storage-core/workspace-storage-provider-config';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { PHOTO } from '@tuturuuu/vision-core/board';
import { BadPhoto, readCleanPhoto } from '@tuturuuu/vision-core/photo';
import { NextResponse } from 'next/server';
import { visionAsk, visionCall } from './db';
import { readBytes, type VisionRequest } from './http';
import { PRIVATE, VisionError, visionJson } from './response';

const TYPE = 'image/webp';
type PhotoParams = { wsId: string; photoId: string };

/** The photos always lie here, also when the workspace has another provider. */
async function files() {
  const admin = await createAdminClient({ noCookie: true });
  return admin.storage.from('workspaces');
}

const who = ({ wsId, actorId }: { wsId: string; actorId: string }) => ({
  p_ws_id: wsId,
  p_actor: actorId,
});

/** Null when the database counts the files of the workspace itself. */
async function usedElsewhere(
  context: VisionRequest<{ wsId: string }>
): Promise<number | null> {
  const { wsId } = context;
  // Only for the owner, before anything is looked up for this workspace.
  await visionAsk('vision_room', { ...who(context), p_elsewhere: null });
  try {
    const { provider } = await resolveWorkspaceStorageConfig(wsId);
    if (provider === 'supabase') return null;
    return (await getWorkspaceStorageOverviewForProvider(wsId, provider, true))
      .totalSize;
  } catch {
    // Neither "nothing is free" nor "enough is free" would be true.
    throw new VisionError('try_again');
  }
}

/** The bytes if they are exactly the ones that belong there, else null. */
async function readFile(
  objectKey: string,
  sha256: string,
  size: number
): Promise<Uint8Array<ArrayBuffer> | null> {
  const { data, error } = await (await files()).download(objectKey);
  if (error || !data || data.size !== size) return null;
  const bytes = new Uint8Array(await data.arrayBuffer());
  const found = createHash('sha256').update(bytes).digest('hex');
  return found === sha256 ? bytes : null;
}

async function keepFile(objectKey: string, bytes: Uint8Array, sha256: string) {
  try {
    const { error } = await (
      await files()
    ).upload(objectKey, bytes, { contentType: TYPE, upsert: false });
    return !error && (await readFile(objectKey, sha256, bytes.length)) !== null;
  } catch {
    return false;
  }
}

/**
 * First the row with the name of this attempt, then the file, and only then it
 * counts. Wherever this stops, the name is on the row or on the list of the
 * clean-up, and the app sends the same photo again.
 */
export async function putPhoto(context: VisionRequest<PhotoParams>) {
  const { request, params, wsId } = context;
  if (request.headers.get('content-type') !== TYPE)
    throw new VisionError('not_webp');
  const bytes = await readBytes(request, PHOTO.bytes);
  let photo: ReturnType<typeof readCleanPhoto>;
  try {
    photo = readCleanPhoto(bytes);
  } catch (error) {
    if (!(error instanceof BadPhoto)) throw error;
    throw new VisionError('not_webp');
  }
  if (photo.id !== params.photoId) throw new VisionError('wrong_photo');

  const objectKey = `${wsId}/.tuturuuu/vision/${photo.id}-${randomBytes(16).toString('hex')}.webp`;
  const { status } = await visionAsk('vision_reserve_photo', {
    ...who(context),
    p_id: photo.id,
    p_sha256: photo.sha256,
    p_size: bytes.length,
    p_width: photo.width,
    p_height: photo.height,
    p_object_key: objectKey,
    p_elsewhere: await usedElsewhere(context),
  });
  if (status === 'waiting') {
    const isThere = await keepFile(objectKey, bytes, photo.sha256);
    const end = await visionCall('vision_finish_photo', {
      p_object_key: objectKey,
      p_is_there: isThere,
    });
    // Also when a second attempt has taken over. Then that one counts.
    if (end !== 'stored') throw new VisionError('try_again');
  } else if (status !== 'stored') throw new VisionError('try_again');
  return visionJson({ id: photo.id, size: bytes.length });
}

export async function readPhoto(context: VisionRequest<PhotoParams>) {
  const found = await visionAsk<{
    object_key: string;
    sha256: string;
    size: number;
  }>('vision_read_photo', { ...who(context), p_id: context.params.photoId });
  const bytes = await readFile(found.object_key, found.sha256, found.size);
  if (!bytes) throw new VisionError('try_again');
  return new NextResponse(bytes, {
    headers: {
      ...PRIVATE,
      'Content-Type': TYPE,
      'Content-Length': String(bytes.length),
      'Content-Disposition': 'attachment',
      'Cross-Origin-Resource-Policy': 'same-origin',
    },
  });
}

/** Only a hint before a move. What counts is decided with each photo and board. */
export async function readRoom(context: VisionRequest<{ wsId: string }>) {
  // The status says only that it worked.
  const { status: _, ...room } = await visionAsk('vision_room', {
    ...who(context),
    p_elsewhere: await usedElsewhere(context),
  });
  return visionJson(room);
}
