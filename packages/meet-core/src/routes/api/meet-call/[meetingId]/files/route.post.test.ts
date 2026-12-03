import { beforeEach, expect, it, vi } from 'vitest';
import {
  MEET_CHAT_FILE_MAX_BYTES,
  MEET_CHAT_FILE_REQUEST_MAX_BYTES,
} from '@tuturuuu/meet-core/features/call/lib/chat-attachment-policy';

const fixture = vi.hoisted(() => ({
  callRoomService: vi.fn(),
  upload: vi.fn(),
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
  deleteWorkspaceStorageObjectByPath: vi.fn(),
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
import { POST } from './route';

const meetingId = '5e5217de-9bb3-4e20-8d99-526ad3e7e34f';
const url = `https://meet.test/api/meet-call/${meetingId}/files`;

beforeEach(() => {
  fixture.callRoomService.mockReset();
  fixture.upload.mockReset();
});

function post(body: BodyInit, headers?: HeadersInit) {
  return POST(new Request(url, { method: 'POST', body, headers }), {
    params: Promise.resolve({ meetingId }),
  });
}

it('refuses a non-participant before reading the upload', async () => {
  fixture.callRoomService.mockRejectedValueOnce(
    new MeetCallAccessError(403, 'Workspace access denied')
  );
  const response = await post('not-read', { 'content-length': '8' });
  expect(response.status).toBe(403);
  expect(fixture.upload).not.toHaveBeenCalled();
  expect(fixture.callRoomService).toHaveBeenCalledWith(expect.anything(), {
    action: 'read',
  });
});

it('stores a 600 KB PNG for a participant', async () => {
  fixture.callRoomService.mockResolvedValueOnce(undefined);
  fixture.upload.mockResolvedValueOnce(undefined);
  const file = new File([new Uint8Array(600 * 1024)], 'shot.png', {
    type: 'image/png',
  });
  const form = new FormData();
  form.set('file', file);
  const response = await post(form);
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
  fixture.callRoomService.mockResolvedValueOnce(undefined);
  const response = await post('small', {
    'content-length': String(MEET_CHAT_FILE_REQUEST_MAX_BYTES + 1),
  });
  expect(response.status).toBe(413);
  expect(await response.json()).toMatchObject({ code: 'file_too_large' });
  expect(fixture.upload).not.toHaveBeenCalled();
  expect(MEET_CHAT_FILE_MAX_BYTES).toBe(25 * 1024 * 1024);
});

it('returns 415 for a type outside the allowlist', async () => {
  fixture.callRoomService.mockResolvedValueOnce(undefined);
  const file = new File([new Uint8Array(32)], 'run.exe', {
    type: 'application/x-msdownload',
  });
  const form = new FormData();
  form.set('file', file);
  const response = await post(form);
  expect(response.status).toBe(415);
  expect(await response.json()).toMatchObject({ code: 'file_type' });
  expect(fixture.upload).not.toHaveBeenCalled();
});

it('refuses a filename extension that disagrees with the declared type', async () => {
  fixture.callRoomService.mockResolvedValueOnce(undefined);
  const form = new FormData();
  form.set('file', new File(['data'], 'document.html', { type: 'image/png' }));
  const response = await post(form);
  expect(response.status).toBe(415);
  expect(fixture.upload).not.toHaveBeenCalled();
});

it('strips directional controls and excludes the display name from the object key', async () => {
  fixture.callRoomService.mockResolvedValue(undefined);
  const form = new FormData();
  form.set('file', new File(['data'], 'shot\u202e.PNG', { type: 'image/png' }));
  const response = await post(form);
  expect(response.status).toBe(200);
  const receipt = await response.json();
  expect(receipt.name).toBe('shot_.PNG');
  expect(fixture.upload.mock.calls[0]?.[1]).toBe(
    `Meet/${meetingId}/Chat/${receipt.id}.png`
  );
});
