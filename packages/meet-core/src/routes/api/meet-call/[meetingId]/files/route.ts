import { meetPathForRequest } from '@tuturuuu/utils/meet-url';
import { MeetCallAccessError } from '@tuturuuu/meet-core/features/call/lib/call-access';
import {
  chatFileExtension,
  sanitizeChatFileName,
  MEET_CHAT_FILE_MAX_BYTES,
  MEET_CHAT_FILE_REQUEST_MAX_BYTES,
} from '@tuturuuu/meet-core/features/call/lib/chat-attachment-policy';
import { readBoundedFormData } from '@tuturuuu/meet-core/features/call/server/read-upload';
import {
  callRoomService,
  personalWorkspace,
  roomRoute,
} from '@tuturuuu/meet-core/features/call/server/room-service';
import {
  createWorkspaceStorageSignedReadUrl,
  deleteWorkspaceStorageObjectByPath,
  uploadWorkspaceStorageFileDirect,
} from '@tuturuuu/storage-core/workspace-storage-provider';
import { connection } from 'next/server';
import { z } from 'zod';

const uploadIdHeader = 'x-meet-chat-upload-id';
const uploadBytesHeader = 'x-meet-chat-upload-bytes';

function storageConflict(error: unknown) {
  return (
    typeof error === 'object' &&
    error !== null &&
    'status' in error &&
    (error as { status?: number }).status === 409 &&
    (error as { name?: string }).name === 'WorkspaceStorageError'
  );
}

async function drainExpiredUploads(
  access: Parameters<Parameters<typeof roomRoute>[2]>[0]
) {
  for (let page = 0; page < 5; page += 1) {
    const reaped = await callRoomService<{
      deletes?: { generation: string; path: string; storageWsId: string }[];
    }>(access, { action: 'attachment.reap' });
    const claimed = reaped.deletes ?? [];
    if (!claimed.length) return;
    const removed: { generation: string }[] = [];
    for (const item of claimed) {
      try {
        await deleteWorkspaceStorageObjectByPath(item.storageWsId, item.path);
        removed.push({ generation: item.generation });
      } catch (error) {
        console.warn('Meet chat upload delete failed', error);
        await callRoomService(access, {
          action: 'attachment.reapFailed',
          generation: item.generation,
        }).catch(() => undefined);
      }
    }
    if (removed.length)
      await callRoomService(access, {
        action: 'attachment.reaped',
        acks: removed,
      });
    if (claimed.length < 20) return;
  }
}

function declaredUpload(request: Request) {
  const clientUploadId = request.headers.get(uploadIdHeader) ?? '';
  const size = Number(request.headers.get(uploadBytesHeader));
  if (
    !z.uuid().safeParse(clientUploadId).success ||
    !Number.isSafeInteger(size) ||
    size < 1 ||
    size > MEET_CHAT_FILE_MAX_BYTES
  )
    throw new MeetCallAccessError(400, 'Invalid attachment', 'file_type');
  return { clientUploadId, size };
}

type Params = { params: Promise<{ meetingId: string }> };
export async function POST(request: Request, { params }: Params) {
  const { meetingId } = await params;
  return roomRoute(request, meetingId, async (access) => {
    // Admission and the room/actor budget run before the body is read and
    // before any storage call. A repeated client upload id returns the file
    // that was already registered.
    await drainExpiredUploads(access);
    const declared = declaredUpload(request);
    const reserved = await callRoomService<{
      already?: boolean;
      reserved?: boolean;
      id?: string;
      name?: string;
      size?: number;
      contentType?: string;
    }>(access, {
      action: 'attachment.reserve',
      clientUploadId: declared.clientUploadId,
      size: declared.size,
    });
    if (reserved.already)
      return {
        id: reserved.id,
        name: reserved.name,
        size: reserved.size,
        contentType: reserved.contentType,
      };
    const release = () =>
      callRoomService(access, {
        action: 'attachment.release',
        clientUploadId: declared.clientUploadId,
      }).catch(() => undefined);
    let form: FormData;
    try {
      form = await readBoundedFormData(
        request,
        MEET_CHAT_FILE_REQUEST_MAX_BYTES
      );
    } catch (error) {
      await release();
      if (error instanceof MeetCallAccessError && error.status === 413)
        throw new MeetCallAccessError(
          413,
          'Files must be 25 MB or smaller',
          'file_too_large'
        );
      throw error;
    }
    const file = form.get('file');
    const extension =
      file instanceof File ? chatFileExtension(file.name, file.type) : null;
    if (
      !(file instanceof File) ||
      !file.size ||
      file.size > declared.size ||
      file.size > MEET_CHAT_FILE_MAX_BYTES
    ) {
      await release();
      throw new MeetCallAccessError(
        413,
        'Files must be 25 MB or smaller',
        'file_too_large'
      );
    }
    if (!extension) {
      await release();
      throw new MeetCallAccessError(
        415,
        'This file type is not supported',
        'file_type'
      );
    }
    const contentType = file.type;
    const id = declared.clientUploadId;
    const name = sanitizeChatFileName(file.name);
    const wsId = await personalWorkspace(access.meeting.creator_id!);
    const generation = crypto.randomUUID();
    const path = `Meet/${meetingId.toLowerCase()}/Chat/${id}.${generation}.${extension}`;
    const claimed = await callRoomService<{ path: string }>(access, {
      action: 'attachment.writing',
      clientUploadId: id,
      generation,
      path,
      storageWsId: wsId,
    });
    try {
      await uploadWorkspaceStorageFileDirect(
        wsId,
        claimed.path,
        new Uint8Array(await file.arrayBuffer()),
        { contentType, upsert: false }
      );
    } catch (error) {
      const conflict = storageConflict(error);
      const failed = await callRoomService<{
        path?: string;
        storageWsId?: string;
        generation?: string;
      }>(access, {
        action: 'attachment.failed',
        clientUploadId: id,
        ...(conflict ? { conflict: true as const } : {}),
      }).catch(() => undefined);
      if (!conflict && failed?.path && failed.storageWsId) {
        try {
          await deleteWorkspaceStorageObjectByPath(
            failed.storageWsId,
            failed.path
          );
          if (failed.generation)
            await callRoomService(access, {
              action: 'attachment.reaped',
              acks: [{ generation: failed.generation }],
            });
        } catch (deleteError) {
          console.warn('Meet chat upload delete failed', deleteError);
        }
      }
      throw error;
    }
    let refusedUploadCleaned = false;
    try {
      const stored = await callRoomService<{
        path?: string;
        storageWsId?: string;
        generation?: string;
        cancelled?: boolean;
      }>(access, {
        action: 'attachment.stored',
        clientUploadId: id,
        path,
        storageWsId: wsId,
      });
      if (stored.cancelled) {
        if (stored.path && stored.storageWsId) {
          try {
            await deleteWorkspaceStorageObjectByPath(
              stored.storageWsId,
              stored.path
            );
            if (stored.generation)
              await callRoomService(access, {
                action: 'attachment.reaped',
                acks: [{ generation: stored.generation }],
              });
            refusedUploadCleaned = true;
          } catch (deleteError) {
            console.warn('Meet chat upload delete failed', deleteError);
          }
        }
        throw new MeetCallAccessError(409, 'Attachment was cancelled');
      }
      await callRoomService(access, {
        action: 'attach',
        attachment: {
          id,
          name,
          size: file.size,
          contentType,
          path,
          storageWsId: wsId,
        },
      });
    } catch (error) {
      // A lost response can follow a committed attachment. Never delete its
      // bytes unless the service definitively rejected registration. A refusal
      // that names no key still deletes the key this request just wrote.
      if (
        !refusedUploadCleaned &&
        error instanceof MeetCallAccessError &&
        error.status >= 400 &&
        error.status < 500
      ) {
        const released = await callRoomService<{
          path?: string;
          storageWsId?: string;
          generation?: string;
        }>(access, {
          action: 'attachment.release',
          clientUploadId: id,
        }).catch(() => undefined);
        const ownKey = !released?.path || !released.storageWsId;
        try {
          await deleteWorkspaceStorageObjectByPath(
            ownKey ? wsId : released.storageWsId!,
            ownKey ? path : released.path!
          );
          const acked = ownKey ? generation : released.generation;
          if (acked)
            await callRoomService(access, {
              action: 'attachment.reaped',
              acks: [{ generation: acked }],
            });
          if (!ownKey)
            await callRoomService(access, {
              action: 'attachment.purged',
              clientUploadId: id,
            });
        } catch (deleteError) {
          console.warn('Meet chat upload delete failed', deleteError);
        }
      }
      throw error;
    }
    return { id, name, size: file.size, contentType };
  });
}
export async function GET(request: Request, { params }: Params) {
  await connection();
  const { meetingId } = await params;
  return roomRoute(request, meetingId, async (access) => {
    await drainExpiredUploads(access);
    const id = new URL(request.url).searchParams.get('id');
    if (!z.uuid().safeParse(id).success)
      throw new MeetCallAccessError(400, 'Invalid attachment');
    const file = await callRoomService<{
      path: string;
      storageWsId: string;
      name: string;
      size: number;
      contentType: string;
    }>(access, { action: 'attachment', id });
    const { name, size, contentType } = file;
    const downloadUrl = await createWorkspaceStorageSignedReadUrl(
      file.storageWsId,
      file.path,
      { expiresIn: 120, contentType }
    );
    if (new URL(request.url).searchParams.get('download') === '1')
      return new Response(null, {
        status: 307,
        headers: { Location: downloadUrl },
      });
    // Only these fields leave the route; where the bytes live and who
    // uploaded them stay on the server.
    return {
      id,
      name,
      size,
      contentType,
      // Authorize again and mint a fresh signed URL when opened, including after
      // a long call. No polling or changing a playing video's source is needed.
      url: meetPathForRequest(
        `/api/meet-call/${encodeURIComponent(meetingId)}/files?id=${encodeURIComponent(id!)}&download=1`,
        request.url
      ),
    };
  });
}

export async function DELETE(request: Request, { params }: Params) {
  const { meetingId } = await params;
  return roomRoute(request, meetingId, async (access) => {
    await drainExpiredUploads(access);
    const input = z
      .object({ id: z.uuid().optional(), clientUploadId: z.uuid().optional() })
      .refine((value) => value.id || value.clientUploadId)
      .safeParse(await request.json().catch(() => null));
    if (!input.success)
      throw new MeetCallAccessError(400, 'Invalid attachment');
    if (input.data.clientUploadId) {
      const released = await callRoomService<{
        path?: string;
        storageWsId?: string;
        id?: string;
        generation?: string;
      }>(access, {
        action: 'attachment.release',
        clientUploadId: input.data.clientUploadId,
      });
      if (released.path && released.storageWsId) {
        await deleteWorkspaceStorageObjectByPath(
          released.storageWsId,
          released.path
        );
        if (released.generation)
          await callRoomService(access, {
            action: 'attachment.reaped',
            acks: [{ generation: released.generation }],
          });
        await callRoomService(access, {
          action: 'attachment.purged',
          clientUploadId: input.data.clientUploadId,
        });
      }
      return { ok: true };
    }
    const file = await callRoomService<{
      path: string;
      storageWsId: string;
      generation?: string;
    }>(access, { action: 'attachment.discard', id: input.data.id! });
    await deleteWorkspaceStorageObjectByPath(file.storageWsId, file.path);
    if (file.generation)
      await callRoomService(access, {
        action: 'attachment.reaped',
        acks: [{ generation: file.generation }],
      });
    await callRoomService(access, {
      action: 'attachment.deleted',
      id: input.data.id,
    });
    return { ok: true };
  });
}
