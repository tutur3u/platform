import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  callRoomService: vi.fn(),
  signedReadUrl: vi.fn(),
  AccessError: class extends Error {
    constructor(
      public status: number,
      message: string
    ) {
      super(message);
    }
  },
}));

vi.mock('server-only', () => ({}));
vi.mock('next/server', () => ({ connection: async () => {} }));
vi.mock('@tuturuuu/meet-core/features/call/lib/call-access', () => ({
  MeetCallAccessError: mocks.AccessError,
}));
vi.mock('@tuturuuu/utils/meet-url', () => ({
  meetPathForRequest: (_request: Request, path: string) => path,
}));
vi.mock('@tuturuuu/meet-core/features/call/server/room-service', () => ({
  callRoomService: mocks.callRoomService,
  personalWorkspace: vi.fn(),
  roomRoute: async (
    _request: Request,
    _meetingId: string,
    handler: (access: object) => Promise<unknown>
  ) => {
    try {
      const body = await handler({});
      return body instanceof Response ? body : Response.json(body);
    } catch (error) {
      const status = (error as { status?: number }).status ?? 500;
      return Response.json({ error: 'refused' }, { status });
    }
  },
}));
vi.mock('@tuturuuu/storage-core/workspace-storage-provider', () => ({
  createWorkspaceStorageSignedReadUrl: mocks.signedReadUrl,
  createWorkspaceStorageUploadPayload: vi.fn(),
  deleteWorkspaceStorageObjectByPath: vi.fn(),
  getWorkspaceStorageObjectMetadataForProvider: vi.fn(),
  resolveWorkspaceStorageProvider: vi.fn(),
  WorkspaceStorageError: class extends Error {},
}));

import { GET } from './route';

const meetingId = '7f2a528e-3bff-40ee-bfda-5b944ad03ed8';
const sessionId = '44444444-4444-4444-8444-444444444444';
const params = { params: Promise.resolve({ meetingId }) };
const get = (query = '') =>
  GET(
    new Request(
      `https://meet.example.test/api/meet-call/${meetingId}/recording${query}`
    ),
    params
  );

afterEach(() => vi.clearAllMocks());

describe('recording route', () => {
  it('signs no download link when the room refuses the viewer', async () => {
    mocks.callRoomService.mockRejectedValue(
      new mocks.AccessError(403, 'Recording access is disabled')
    );
    expect((await get()).status).toBe(403);
    expect((await get(`?sessionId=${sessionId}`)).status).toBe(403);
    expect((await get(`?sessionId=${sessionId}&download=1`)).status).toBe(403);
    expect(mocks.signedReadUrl).not.toHaveBeenCalled();
    expect(mocks.callRoomService).toHaveBeenCalledWith(
      {},
      { action: 'recording.read', sessionId },
      { retryRead: true }
    );
  });

  it('signs a short-lived link only after the room serves the recording', async () => {
    mocks.callRoomService.mockResolvedValue({
      path: 'recording.webm',
      storageWsId: '22222222-2222-4222-8222-222222222222',
    });
    mocks.signedReadUrl.mockResolvedValue(
      'https://storage.example.test/signed'
    );
    const response = await get(`?sessionId=${sessionId}&download=1`);
    expect(response.status).toBe(307);
    expect(mocks.signedReadUrl).toHaveBeenCalledWith(
      '22222222-2222-4222-8222-222222222222',
      'recording.webm',
      { expiresIn: 120 }
    );
  });
});
