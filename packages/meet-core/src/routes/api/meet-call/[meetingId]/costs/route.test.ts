import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  MeetCallAccessError: class extends Error {
    constructor(
      readonly status: number,
      message: string
    ) {
      super(message);
    }
  },
  access: vi.fn(),
  callRoomService: vi.fn(),
  isVerifiedStaff: vi.fn(),
  sameRoomAudioEnabled: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/meet-core/features/call/lib/call-access', () => ({
  MeetCallAccessError: mocks.MeetCallAccessError,
}));
vi.mock('next/server', () => ({
  connection: async () => {},
}));
vi.mock('@tuturuuu/meet-core/features/call/server/same-room-audio', () => ({
  isVerifiedMeetStaffUser: mocks.isVerifiedStaff,
  isMeetSameRoomAudioEnabled: mocks.sameRoomAudioEnabled,
}));
vi.mock('@tuturuuu/meet-core/features/call/server/room-service', () => ({
  callRoomService: mocks.callRoomService,
  roomRoute: async (
    _request: Request,
    _meetingId: string,
    run: (access: unknown) => Promise<unknown>
  ) => {
    try {
      const result = await run(await mocks.access());
      return Response.json(result);
    } catch (error) {
      const status =
        error instanceof mocks.MeetCallAccessError ? error.status : 500;
      return Response.json(
        { error: error instanceof Error ? error.message : 'failed' },
        { status }
      );
    }
  },
}));

import { GET } from './route';

const meetingId = '00000000-0000-4000-8000-000000000010';
const context = { params: Promise.resolve({ meetingId }) };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.sameRoomAudioEnabled.mockReturnValue(true);
  mocks.callRoomService.mockResolvedValue({
    sameRoomAudio: { groupCreates: 1, groupJoins: 2 },
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('GET /api/meet-call/[meetingId]/costs same-room telemetry scope', () => {
  it.each([false, true])(
    'returns 404 with audio off (host: %s)',
    async (isHost) => {
      mocks.sameRoomAudioEnabled.mockReturnValue(false);
      mocks.access.mockResolvedValue({
        isHost,
        user: { id: 'staff-1', email: 'engineer@tuturuuu.com' },
      });

      const response = await GET(
        new Request(
          `https://meet.tuturuuu.com/api/meet-call/${meetingId}/costs?scope=same-room-telemetry`
        ),
        context
      );

      expect(response.status).toBe(404);
      expect(mocks.access).not.toHaveBeenCalled();
      expect(mocks.isVerifiedStaff).not.toHaveBeenCalled();
      expect(mocks.callRoomService).not.toHaveBeenCalled();
    }
  );

  it('allows verified non-host staff to read same-room telemetry without host cost access', async () => {
    mocks.access.mockResolvedValue({
      isHost: false,
      user: { id: 'staff-1', email: 'engineer@tuturuuu.com' },
      meeting: { id: meetingId, ws_id: 'ws-1' },
    });
    mocks.isVerifiedStaff.mockResolvedValue(true);

    const telemetryRes = await GET(
      new Request(
        `https://meet.tuturuuu.com/api/meet-call/${meetingId}/costs?scope=same-room-telemetry`
      ),
      context
    );
    expect(telemetryRes.status).toBe(200);
    expect(mocks.callRoomService).toHaveBeenCalledWith(
      expect.objectContaining({ isHost: false }),
      { action: 'sameRoomAudio.telemetry.read' },
      { sameRoomAudioStaff: true, retryRead: true }
    );

    // Default costs scope stays host-only even for staff.
    const costsRes = await GET(
      new Request(`https://meet.tuturuuu.com/api/meet-call/${meetingId}/costs`),
      context
    );
    expect(costsRes.status).toBe(403);
  });

  it('denies non-host non-staff callers from reading same-room telemetry', async () => {
    mocks.access.mockResolvedValue({
      isHost: false,
      user: { id: 'user-2', email: 'guest@example.com' },
      meeting: { id: meetingId, ws_id: 'ws-1' },
    });
    mocks.isVerifiedStaff.mockResolvedValue(false);

    const res = await GET(
      new Request(
        `https://meet.tuturuuu.com/api/meet-call/${meetingId}/costs?scope=same-room-telemetry`
      ),
      context
    );
    expect(res.status).toBe(403);
    expect(mocks.callRoomService).not.toHaveBeenCalled();
  });

  it('allows room hosts to read both same-room telemetry and costs', async () => {
    mocks.access.mockResolvedValue({
      isHost: true,
      user: { id: 'host-1', email: 'host@example.com' },
      meeting: { id: meetingId, ws_id: 'ws-1' },
    });

    const telemetryRes = await GET(
      new Request(
        `https://meet.tuturuuu.com/api/meet-call/${meetingId}/costs?scope=same-room-telemetry`
      ),
      context
    );
    expect(telemetryRes.status).toBe(200);
    expect(mocks.isVerifiedStaff).not.toHaveBeenCalled();
    expect(mocks.callRoomService).toHaveBeenCalledWith(
      expect.objectContaining({ isHost: true }),
      { action: 'sameRoomAudio.telemetry.read' },
      { retryRead: true }
    );
  });
});
