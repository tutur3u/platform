import { meetPathForRequest } from '@tuturuuu/utils/meet-url';
import { MeetCallAccessError } from '@tuturuuu/meet-core/features/call/lib/call-access';
import {
  isAllowedChatFileType,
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

type Params = { params: Promise<{ meetingId: string }> };
export async function POST(request: Request, { params }: Params) {
  const { meetingId } = await params;
  return roomRoute(request, meetingId, async (access) => {
    // Participant check before any body read. The proxy also skips buffering
    // this path and rejects an oversized Content-Length unread.
    await callRoomService(access, { action: 'read' });
    let form: FormData;
    try {
      form = await readBoundedFormData(
        request,
        MEET_CHAT_FILE_REQUEST_MAX_BYTES
      );
    } catch (error) {
      if (error instanceof MeetCallAccessError && error.status === 413)
        throw new MeetCallAccessError(
          413,
          'Files must be 25 MB or smaller',
          'file_too_large'
        );
      throw error;
    }
    const file = form.get('file');
    if (
      !(file instanceof File) ||
      !file.size ||
      file.size > MEET_CHAT_FILE_MAX_BYTES
    )
      throw new MeetCallAccessError(
        413,
        'Files must be 25 MB or smaller',
        'file_too_large'
      );
    const id = crypto.randomUUID(),
      name =
        Array.from(file.name, (character) =>
          character.charCodeAt(0) < 32 ||
          character === '/' ||
          character === '\\'
            ? '_'
            : character
        )
          .join('')
          .slice(0, 180) || 'file';
    const wsId = await personalWorkspace(access.meeting.creator_id!);
    const path = `Meet/${meetingId}/Chat/${id}-${name}`;
    const contentType = file.type;
    if (!isAllowedChatFileType(contentType))
      throw new MeetCallAccessError(
        415,
        'This file type is not supported',
        'file_type'
      );
    await uploadWorkspaceStorageFileDirect(
      wsId,
      path,
      new Uint8Array(await file.arrayBuffer()),
      { contentType, upsert: false }
    );
    try {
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
      // bytes unless the service definitively rejected registration.
      if (
        error instanceof MeetCallAccessError &&
        error.status >= 400 &&
        error.status < 500
      )
        await deleteWorkspaceStorageObjectByPath(wsId, path).catch(
          () => undefined
        );
      throw error;
    }
    return { id, name, size: file.size, contentType };
  });
}
export async function GET(request: Request, { params }: Params) {
  await connection();
  const { meetingId } = await params;
  return roomRoute(request, meetingId, async (access) => {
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
      { expiresIn: 120 }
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
    const input = z
      .object({ id: z.uuid() })
      .safeParse(await request.json().catch(() => null));
    if (!input.success)
      throw new MeetCallAccessError(400, 'Invalid attachment');
    const file = await callRoomService<{ path: string; storageWsId: string }>(
      access,
      { action: 'attachment.discard', id: input.data.id }
    );
    await deleteWorkspaceStorageObjectByPath(file.storageWsId, file.path);
    await callRoomService(access, {
      action: 'attachment.deleted',
      id: input.data.id,
    });
    return { ok: true };
  });
}
