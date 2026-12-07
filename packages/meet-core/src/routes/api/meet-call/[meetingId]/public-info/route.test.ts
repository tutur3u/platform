import { beforeEach, describe, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({
  access: {
    user: { id: 'host-1' },
    isHost: true,
    scenarioRoom: false,
    meeting: {
      id: '00000000-0000-4000-8000-000000000001',
      ws_id: 'ws-1',
      creator_id: 'host-1',
      name: 'Confidential Scenario',
      time: null,
    },
  },
  readPolicy: vi.fn(),
  roomService: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('next/server', () => ({ connection: async () => undefined }));
vi.mock('@tuturuuu/meet-core/runtime', () => ({ MEETING_APP: 'meet' }));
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
vi.mock('@tuturuuu/meet-core/features/meeting-ai/server/room-access', () => ({
  readMeetingRoomPolicy: f.readPolicy,
}));
vi.mock('@tuturuuu/meet-core/features/call/server/room-service', () => ({
  callRoomService: f.roomService,
  roomRoute: async (
    _request: Request,
    _meetingId: string,
    work: (access: typeof f.access) => Promise<unknown>
  ) => {
    try {
      return Response.json(await work(f.access));
    } catch (error) {
      const problem = error as { status?: number; message?: string };
      return Response.json(
        { error: problem.message },
        { status: problem.status ?? 500 }
      );
    }
  },
}));

import { GET, PATCH } from './route';

beforeEach(() => {
  vi.clearAllMocks();
  f.access.scenarioRoom = false;
  f.readPolicy.mockResolvedValue({
    settings: { publicLinkPreview: false },
    ended: false,
  });
  f.roomService.mockResolvedValue({ ok: true });
});

describe('INV-08: public-info route refuses dedicated scenario rooms with 404', () => {
  it('returns 404 on GET and PATCH when access.scenarioRoom is true without touching room policy', async () => {
    f.access.scenarioRoom = true;
    const params = Promise.resolve({
      meetingId: f.access.meeting.id,
    });

    const getRes = await GET(
      new Request('https://meet.test/api/meet-call/m1/public-info'),
      { params }
    );
    expect(getRes.status).toBe(404);

    const patchRes = await PATCH(
      new Request('https://meet.test/api/meet-call/m1/public-info', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ enabled: true }),
      }),
      { params }
    );
    expect(patchRes.status).toBe(404);
    expect(f.readPolicy).not.toHaveBeenCalled();
    expect(f.roomService).not.toHaveBeenCalled();
  });
});
