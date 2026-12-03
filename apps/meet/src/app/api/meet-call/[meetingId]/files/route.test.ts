import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  personal: vi.fn(async () => 'creator-drive'),
  service: vi.fn(
    async (_access, command: { action?: string; path?: string }) =>
      command?.action === 'attachment.writing'
        ? { path: command.path, storageWsId: 'creator-drive' }
        : {}
  ),
  upload: vi.fn(
    async (
      _ws: string,
      _path: string,
      _bytes: Uint8Array,
      _options: unknown
    ) => ({})
  ),
  remove: vi.fn(async () => ({})),
}));
vi.mock('@tuturuuu/meet-core/features/call/lib/call-access', () => ({
  MeetCallAccessError: class extends Error {
    constructor(
      public status: number,
      message: string
    ) {
      super(message);
    }
  },
}));
vi.mock('@tuturuuu/storage-core/workspace-storage-provider', () => ({
  uploadWorkspaceStorageFileDirect: mocks.upload,
  deleteWorkspaceStorageObjectByPath: mocks.remove,
  createWorkspaceStorageSignedReadUrl: vi.fn(),
}));
vi.mock('@tuturuuu/meet-core/features/call/server/room-service', () => ({
  personalWorkspace: mocks.personal,
  callRoomService: mocks.service,
  roomRoute: async (
    _request: Request,
    _id: string,
    run: (access: unknown) => Promise<unknown>
  ) =>
    Response.json(
      await run({ user: { id: 'guest' }, meeting: { creator_id: 'creator' } })
    ),
}));

import { MeetCallAccessError } from '@tuturuuu/meet-core/features/call/lib/call-access';
import { DELETE, POST } from './route';

const params = { params: Promise.resolve({ meetingId: 'room' }) };
const uploadId = '44444444-4444-4444-8444-444444444444';
function request() {
  const form = new FormData();
  form.set('file', new File(['picture'], 'photo.png', { type: 'image/png' }));
  const drafted = new Request('https://meet.test/api/meet-call/room/files', {
    method: 'POST',
    body: form,
  });
  const headers = new Headers(drafted.headers);
  headers.set('x-meet-chat-upload-id', uploadId);
  headers.set('x-meet-chat-upload-bytes', '7');
  return new Request(drafted, { headers });
}
beforeEach(() => vi.clearAllMocks());
it('checks admission before uploading into the creator personal Drive', async () => {
  const response = await POST(request(), params);
  expect(response.status).toBe(200);
  expect(mocks.service).toHaveBeenCalledWith(expect.anything(), {
    action: 'attachment.reserve',
    clientUploadId: uploadId,
    size: 7,
  });
  expect(mocks.personal).toHaveBeenCalledWith('creator');
  expect(mocks.upload).toHaveBeenCalledWith(
    'creator-drive',
    expect.stringMatching(/^Meet\/room\/Chat\//),
    expect.any(Uint8Array),
    { contentType: 'image/png', upsert: false }
  );
  expect(mocks.service).toHaveBeenLastCalledWith(
    expect.anything(),
    expect.objectContaining({
      action: 'attach',
      attachment: expect.objectContaining({
        storageWsId: 'creator-drive',
        name: 'photo.png',
      }),
    })
  );
  expect(await response.json()).not.toHaveProperty('path');
});
it('does not upload if room admission fails', async () => {
  mocks.service.mockRejectedValueOnce(new Error('Not admitted'));
  await expect(POST(request(), params)).rejects.toThrow('Not admitted');
  expect(mocks.upload).not.toHaveBeenCalled();
});
it('cleans up only this upload when attachment registration fails', async () => {
  let claimedPath: string | undefined;
  mocks.service.mockImplementation(
    async (_access, command: { action?: string; path?: string }) => {
      if (command.action === 'attach')
        throw new MeetCallAccessError(403, 'Room ended');
      if (command.action === 'attachment.writing') {
        claimedPath = command.path;
        return { path: command.path, storageWsId: 'creator-drive' };
      }
      if (command.action === 'attachment.release')
        return { path: claimedPath, storageWsId: 'creator-drive' };
      return {};
    }
  );
  await expect(POST(request(), params)).rejects.toThrow('Room ended');
  expect(mocks.remove).toHaveBeenCalledWith(
    'creator-drive',
    mocks.upload.mock.calls[0]?.[1]
  );
});

it('preserves uploaded bytes when the registration outcome is uncertain', async () => {
  mocks.service.mockImplementation(
    async (_access, command: { action?: string; path?: string }) => {
      if (command.action === 'attach') throw new Error('Response lost');
      if (command.action === 'attachment.writing')
        return { path: command.path, storageWsId: 'creator-drive' };
      return {};
    }
  );
  await expect(POST(request(), params)).rejects.toThrow('Response lost');
  expect(mocks.remove).not.toHaveBeenCalled();
});

it('reclaims the attachment slot only after deleting its server-owned storage path', async () => {
  const id = '11111111-1111-4111-8111-111111111111';
  mocks.service.mockImplementation(
    async (_access, command: { action?: string }) => {
      if (command.action === 'attachment.discard')
        return { path: 'Meet/chat/file', storageWsId: 'creator-drive' };
      return {};
    }
  );
  await DELETE(
    new Request('https://meet.test/files', {
      method: 'DELETE',
      body: JSON.stringify({ id }),
    }),
    params
  );
  expect(mocks.remove).toHaveBeenCalledWith('creator-drive', 'Meet/chat/file');
  expect(mocks.service).toHaveBeenLastCalledWith(expect.anything(), {
    action: 'attachment.deleted',
    id,
  });
  expect(mocks.remove.mock.invocationCallOrder[0]).toBeLessThan(
    mocks.service.mock.invocationCallOrder.at(-1)!
  );
});
it('retains cleanup metadata when storage deletion fails', async () => {
  const id = '11111111-1111-4111-8111-111111111111';
  mocks.service.mockImplementation(
    async (_access, command: { action?: string }) => {
      if (command.action === 'attachment.discard')
        return { path: 'Meet/chat/file', storageWsId: 'creator-drive' };
      return {};
    }
  );
  mocks.remove.mockRejectedValueOnce(new Error('Storage unavailable'));
  await expect(
    DELETE(
      new Request('https://meet.test/files', {
        method: 'DELETE',
        body: JSON.stringify({ id }),
      }),
      params
    )
  ).rejects.toThrow('Storage unavailable');
  expect(mocks.service).not.toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ action: 'attachment.deleted' })
  );
});
