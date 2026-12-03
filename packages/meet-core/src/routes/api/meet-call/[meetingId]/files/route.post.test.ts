import { beforeEach, expect, it, vi } from 'vitest';
import {
  MEET_CHAT_FILE_MAX_BYTES,
  MEET_CHAT_FILE_REQUEST_MAX_BYTES,
} from '@tuturuuu/meet-core/features/call/lib/chat-attachment-policy';

const fixture = vi.hoisted(() => ({
  callRoomService: vi.fn(),
  upload: vi.fn(),
  remove: vi.fn(),
}));

vi.mock('next/server', () => ({ connection: async () => undefined }));
vi.mock('@tuturuuu/utils/meet-url', () => ({
  meetPathForRequest: (path: string) => `https://meet.test${path}`,
}));
vi.mock('@tuturuuu/meet-core/features/call/lib/call-access', () => {
  class MeetCallAccessError extends Error {
    constructor(
      public status: number,
      message: string,
      public code?: string
    ) {
      super(message);
      this.name = 'MeetCallAccessError';
    }
  }
  return { MeetCallAccessError };
});
vi.mock('@tuturuuu/storage-core/workspace-storage-provider', () => ({
  createWorkspaceStorageSignedReadUrl: vi.fn(),
  deleteWorkspaceStorageObjectByPath: fixture.remove,
  uploadWorkspaceStorageFileDirect: fixture.upload,
}));
vi.mock('@tuturuuu/meet-core/features/call/server/room-service', () => {
  return {
    callRoomService: fixture.callRoomService,
    personalWorkspace: vi.fn(async () => 'ws-1'),
    roomRoute: async (
      _request: Request,
      _meetingId: string,
      work: (access: unknown) => Promise<unknown>
    ) => {
      try {
        const result = await work({ meeting: { creator_id: 'host' } });
        return result instanceof Response ? result : Response.json(result);
      } catch (error) {
        const status =
          error &&
          typeof error === 'object' &&
          'status' in error &&
          typeof error.status === 'number'
            ? error.status
            : 500;
        const code =
          error &&
          typeof error === 'object' &&
          'code' in error &&
          typeof error.code === 'string'
            ? error.code
            : undefined;
        return Response.json(
          { error: error instanceof Error ? error.message : 'failed', code },
          { status }
        );
      }
    },
  };
});

import { MeetCallAccessError } from '@tuturuuu/meet-core/features/call/lib/call-access';
import { DELETE, POST } from './route';

const meetingId = '5e5217de-9bb3-4e20-8d99-526ad3e7e34f';
const url = `https://meet.test/api/meet-call/${meetingId}/files`;

beforeEach(() => {
  fixture.callRoomService.mockReset();
  let claimedPath: string | undefined;
  let claimedGeneration: string | undefined;
  fixture.callRoomService.mockImplementation(
    async (
      _access,
      command: {
        action?: string;
        path?: string;
        generation?: string;
        conflict?: true;
      }
    ) => {
      if (command.action === 'attachment.writing') {
        claimedPath = command.path;
        claimedGeneration = command.generation;
        return {
          path: command.path,
          storageWsId: 'ws-1',
          generation: command.generation,
        };
      }
      if (
        (command.action === 'attachment.failed' && !command.conflict) ||
        command.action === 'attachment.release'
      )
        return {
          path: claimedPath,
          storageWsId: 'ws-1',
          generation: claimedGeneration,
        };
      return { reserved: true, deletes: [] };
    }
  );
  fixture.upload.mockReset();
  fixture.remove.mockReset();
  fixture.remove.mockResolvedValue(undefined);
});

const uploadId = '44444444-4444-4444-8444-444444444444';
function post(body: BodyInit, size: number, headers?: HeadersInit) {
  const drafted = new Request(url, { method: 'POST', body });
  const requestHeaders = new Headers(drafted.headers);
  if (headers) {
    for (const [name, value] of new Headers(headers))
      requestHeaders.set(name, value);
  }
  requestHeaders.set('x-meet-chat-upload-id', uploadId);
  requestHeaders.set('x-meet-chat-upload-bytes', String(size));
  return POST(new Request(drafted, { headers: requestHeaders }), {
    params: Promise.resolve({ meetingId }),
  });
}

it('refuses a non-participant before reading the upload', async () => {
  fixture.callRoomService.mockImplementation(
    async (_access, command: { action?: string }) => {
      if (command.action === 'attachment.reserve')
        throw new MeetCallAccessError(403, 'Workspace access denied');
      return { deletes: [] };
    }
  );
  const response = await post('not-read', 8, { 'content-length': '8' });
  expect(response.status).toBe(403);
  expect(fixture.upload).not.toHaveBeenCalled();
  expect(fixture.callRoomService).toHaveBeenCalledWith(expect.anything(), {
    action: 'attachment.reserve',
    clientUploadId: uploadId,
    size: 8,
  });
});

it('stores a 600 KB PNG for a participant', async () => {
  fixture.callRoomService.mockResolvedValueOnce({ reserved: true });
  fixture.upload.mockResolvedValueOnce(undefined);
  const file = new File([new Uint8Array(600 * 1024)], 'shot.png', {
    type: 'image/png',
  });
  const form = new FormData();
  form.set('file', file);
  const response = await post(form, file.size);
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body).toMatchObject({
    name: 'shot.png',
    size: 600 * 1024,
    contentType: 'image/png',
  });
  expect(fixture.upload).toHaveBeenCalledOnce();
});

it('returns 413 for a body over 25 MB', async () => {
  fixture.callRoomService.mockResolvedValueOnce({ reserved: true });
  const response = await post('small', 1, {
    'content-length': String(MEET_CHAT_FILE_REQUEST_MAX_BYTES + 1),
  });
  expect(response.status).toBe(413);
  expect(await response.json()).toMatchObject({ code: 'file_too_large' });
  expect(fixture.upload).not.toHaveBeenCalled();
  expect(MEET_CHAT_FILE_MAX_BYTES).toBe(25 * 1024 * 1024);
});

it('returns 415 for a type outside the allowlist', async () => {
  fixture.callRoomService.mockResolvedValueOnce({ reserved: true });
  const file = new File([new Uint8Array(32)], 'run.exe', {
    type: 'application/x-msdownload',
  });
  const form = new FormData();
  form.set('file', file);
  const response = await post(form, file.size);
  expect(response.status).toBe(415);
  expect(await response.json()).toMatchObject({ code: 'file_type' });
  expect(fixture.upload).not.toHaveBeenCalled();
  expect(fixture.callRoomService).toHaveBeenCalledWith(expect.anything(), {
    action: 'attachment.release',
    clientUploadId: uploadId,
  });
});

it('refuses a filename extension that disagrees with the declared type', async () => {
  fixture.callRoomService.mockResolvedValueOnce({ reserved: true });
  const form = new FormData();
  form.set('file', new File(['data'], 'document.html', { type: 'image/png' }));
  const response = await post(form, 4);
  expect(response.status).toBe(415);
  expect(fixture.upload).not.toHaveBeenCalled();
});

it('strips directional controls and excludes the display name from the object key', async () => {
  const form = new FormData();
  form.set('file', new File(['data'], 'shot\u202e.PNG', { type: 'image/png' }));
  const response = await post(form, 4);
  expect(response.status).toBe(200);
  const receipt = await response.json();
  expect(receipt.name).toBe('shot_.PNG');
  expect(fixture.upload.mock.calls[0]?.[1]).toMatch(
    new RegExp(
      `^Meet/${meetingId}/Chat/${receipt.id}\\.[0-9a-f-]{36}\\.png$`,
      'u'
    )
  );
});

it('does not read the body when the reservation is refused', async () => {
  fixture.callRoomService.mockImplementation(
    async (_access, command: { action?: string }) => {
      if (command.action === 'attachment.reserve')
        throw new MeetCallAccessError(
          429,
          'Room attachment limit reached',
          'file_quota'
        );
      return { deletes: [] };
    }
  );
  const response = await POST(
    new Request(url, {
      method: 'POST',
      duplex: 'half',
      headers: {
        'content-type': 'multipart/form-data; boundary=x',
        'x-meet-chat-upload-id': uploadId,
        'x-meet-chat-upload-bytes': '8',
      },
      body: new ReadableStream({
        pull(controller) {
          controller.error(new Error('body was read'));
        },
      }),
    }),
    { params: Promise.resolve({ meetingId }) }
  );
  expect(response.status).toBe(429);
  expect(fixture.upload).not.toHaveBeenCalled();
});

it('returns the stored receipt when the upload was already registered', async () => {
  fixture.callRoomService.mockImplementation(
    async (_access, command: { action?: string }) => {
      if (command.action === 'attachment.reserve')
        return {
          already: true,
          id: uploadId,
          name: 'shot.png',
          size: 4,
          contentType: 'image/png',
        };
      return { deletes: [] };
    }
  );
  const form = new FormData();
  form.set('file', new File(['data'], 'shot.png', { type: 'image/png' }));
  const response = await post(form, 4);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    id: uploadId,
    name: 'shot.png',
    size: 4,
  });
  expect(fixture.upload).not.toHaveBeenCalled();
});

it('deletes the object when attachment registration is rejected', async () => {
  let claimedPath: string | undefined;
  let claimedGeneration: string | undefined;
  fixture.callRoomService.mockImplementation(
    async (
      _access,
      command: { action?: string; path?: string; generation?: string }
    ) => {
      if (command.action === 'attach')
        throw new MeetCallAccessError(409, 'Attachment unavailable');
      if (command.action === 'attachment.writing') {
        claimedPath = command.path;
        claimedGeneration = command.generation;
      }
      if (command.action === 'attachment.release')
        return {
          path: claimedPath,
          storageWsId: 'ws-1',
          generation: claimedGeneration,
        };
      return { reserved: true, deletes: [] };
    }
  );
  const form = new FormData();
  form.set('file', new File(['data'], 'shot.png', { type: 'image/png' }));
  const response = await post(form, 4);
  expect(response.status).toBe(409);
  expect(fixture.remove).toHaveBeenCalledWith(
    'ws-1',
    expect.stringMatching(
      new RegExp(
        `^Meet/${meetingId}/Chat/${uploadId}\\.[0-9a-f-]{36}\\.png$`,
        'u'
      )
    )
  );
});

it('keeps the byte charge when registration cleanup cannot delete the key', async () => {
  fixture.callRoomService.mockImplementation(
    async (
      _access,
      command: { action?: string; path?: string; generation?: string }
    ) => {
      if (command.action === 'attach')
        throw new MeetCallAccessError(409, 'Attachment unavailable');
      if (command.action === 'attachment.writing')
        return {
          path: command.path,
          storageWsId: 'ws-1',
          generation: command.generation,
        };
      if (command.action === 'attachment.release')
        return {
          path: 'Meet/room/Chat/kept.png',
          storageWsId: 'ws-1',
          generation: '10000000-0000-4000-8000-000000000099',
        };
      return { deletes: [] };
    }
  );
  fixture.remove.mockRejectedValueOnce(new Error('Storage unavailable'));
  const form = new FormData();
  form.set('file', new File(['data'], 'shot.png', { type: 'image/png' }));
  const response = await post(form, 4);
  expect(response.status).toBe(409);
  expect(fixture.callRoomService).not.toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ action: 'attachment.reaped' })
  );
  expect(fixture.callRoomService).not.toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ action: 'attachment.purged' })
  );
});

it('acks a cancelled upload after deleting its key', async () => {
  const generation = '10000000-0000-4000-8000-000000000077';
  const storedPath = `Meet/${meetingId}/Chat/${uploadId}.${generation}.png`;
  fixture.callRoomService.mockImplementation(
    async (_access, command: { action?: string }) => {
      if (command.action === 'attachment.stored')
        return {
          cancelled: true,
          path: storedPath,
          storageWsId: 'ws-1',
          generation,
        };
      return { reserved: true, deletes: [] };
    }
  );
  const form = new FormData();
  form.set('file', new File(['data'], 'shot.png', { type: 'image/png' }));
  const response = await post(form, 4);
  expect(response.status).toBe(409);
  expect(fixture.remove).toHaveBeenCalledWith('ws-1', storedPath);
  expect(fixture.callRoomService).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({
      action: 'attachment.reaped',
      acks: [{ generation }],
    })
  );
});

it('deletes the key this request wrote when storage finished after the reservation was gone', async () => {
  fixture.callRoomService.mockImplementation(
    async (_access, command: { action?: string; path?: string }) => {
      if (command.action === 'attachment.stored')
        throw new MeetCallAccessError(409, 'Attachment unavailable');
      if (command.action === 'attachment.release') return { ok: true };
      if (command.action === 'attachment.writing')
        return { path: command.path, storageWsId: 'ws-1', generation: 'gen' };
      return { reserved: true, deletes: [] };
    }
  );
  const form = new FormData();
  form.set('file', new File(['data'], 'shot.png', { type: 'image/png' }));
  const response = await post(form, 4);
  expect(response.status).toBe(409);
  expect(fixture.remove).toHaveBeenCalledWith(
    'ws-1',
    expect.stringMatching(
      new RegExp(
        `^Meet/${meetingId}/Chat/${uploadId}\\.[0-9a-f-]{36}\\.png$`,
        'u'
      )
    )
  );
});

it('does not delete an object when the atomic create loses the race', async () => {
  fixture.upload.mockRejectedValueOnce(
    Object.assign(new Error('exists'), {
      name: 'WorkspaceStorageError',
      status: 409,
    })
  );
  const form = new FormData();
  form.set('file', new File(['data'], 'shot.png', { type: 'image/png' }));
  const response = await post(form, 4);
  expect(response.status).toBe(409);
  expect(fixture.remove).not.toHaveBeenCalled();
  expect(fixture.callRoomService).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({
      action: 'attachment.failed',
      conflict: true,
      clientUploadId: uploadId,
    })
  );
});

it('gives a retry its own storage key', async () => {
  fixture.upload
    .mockRejectedValueOnce(new Error('Drive full'))
    .mockResolvedValueOnce(undefined);
  const form = () => {
    const body = new FormData();
    body.set('file', new File(['data'], 'shot.png', { type: 'image/png' }));
    return body;
  };
  await post(form(), 4);
  const first = fixture.upload.mock.calls[0]?.[1] as string;
  await post(form(), 4);
  const second = fixture.upload.mock.calls[1]?.[1] as string;
  expect(first).not.toBe(second);
  expect(fixture.remove).toHaveBeenCalledWith('ws-1', first);
  expect(fixture.remove).not.toHaveBeenCalledWith('ws-1', second);
});

it('releases the reservation when the storage write throws', async () => {
  fixture.upload.mockRejectedValueOnce(new Error('Drive full'));
  const form = new FormData();
  form.set('file', new File(['data'], 'shot.png', { type: 'image/png' }));
  const response = await post(form, 4);
  expect(response.status).toBe(500);
  expect(fixture.callRoomService).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({
      action: 'attachment.writing',
      clientUploadId: uploadId,
    })
  );
  expect(fixture.callRoomService).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({
      action: 'attachment.failed',
      clientUploadId: uploadId,
    })
  );
  expect(fixture.remove).toHaveBeenCalledWith(
    'ws-1',
    expect.stringMatching(
      new RegExp(
        `^Meet/${meetingId}/Chat/${uploadId}\\.[0-9a-f-]{36}\\.png$`,
        'u'
      )
    )
  );
  const writing = fixture.callRoomService.mock.calls.findIndex(
    ([, command]) =>
      (command as { action?: string }).action === 'attachment.writing'
  );
  const failed = fixture.callRoomService.mock.calls.findIndex(
    ([, command]) =>
      (command as { action?: string }).action === 'attachment.failed'
  );
  expect(writing).toBeGreaterThanOrEqual(0);
  expect(failed).toBeGreaterThan(writing);
  expect(fixture.callRoomService).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ action: 'attachment.reaped' })
  );
  expect(fixture.upload.mock.invocationCallOrder[0]).toBeGreaterThan(
    fixture.callRoomService.mock.invocationCallOrder[writing]!
  );
});

it('deletes storage for a cancelled upload and retries when that delete fails', async () => {
  const body = () =>
    new Request(url, {
      method: 'DELETE',
      body: JSON.stringify({ clientUploadId: uploadId }),
    });
  fixture.callRoomService.mockResolvedValue({
    path: `Meet/${meetingId}/Chat/${uploadId}.png`,
    storageWsId: 'ws-1',
  });
  fixture.remove.mockRejectedValueOnce(new Error('Storage unavailable'));
  const failed = await DELETE(body(), {
    params: Promise.resolve({ meetingId }),
  });
  expect(failed.status).toBe(500);
  expect(fixture.callRoomService).not.toHaveBeenCalledWith(expect.anything(), {
    action: 'attachment.purged',
    clientUploadId: uploadId,
  });
  fixture.remove.mockResolvedValueOnce(undefined);
  const retried = await DELETE(body(), {
    params: Promise.resolve({ meetingId }),
  });
  expect(retried.status).toBe(200);
  expect(fixture.remove).toHaveBeenCalledTimes(2);
  expect(fixture.callRoomService).toHaveBeenLastCalledWith(expect.anything(), {
    action: 'attachment.purged',
    clientUploadId: uploadId,
  });
});
