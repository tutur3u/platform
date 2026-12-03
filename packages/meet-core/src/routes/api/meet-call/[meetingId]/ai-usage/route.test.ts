import { beforeEach, expect, it, vi } from 'vitest';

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
  canAuthorize: vi.fn(),
  classRole: vi.fn(),
  read: vi.fn(),
}));

vi.mock('../../../../../features/call/server/class-role', () => ({
  resolveMeetClassRole: mocks.classRole,
}));
vi.mock('../../../../../features/call/lib/call-access', () => ({
  MeetCallAccessError: mocks.MeetCallAccessError,
}));
vi.mock(
  '../../../../../features/live-assistant/server/meet-ai-credit-source',
  () => ({
    canAuthorizeRoomAiSettings: mocks.canAuthorize,
    requireMeetWorkspaceOwner: vi.fn(),
  })
);
vi.mock(
  '../../../../../features/meeting-ai-usage/server/read-meeting-ai-usage',
  () => ({ readMeetingAiUsage: mocks.read })
);
vi.mock('../../../../../features/call/server/room-service', () => ({
  roomRoute: async (
    _request: Request,
    _meetingId: string,
    run: (access: unknown) => Promise<unknown>
  ) => {
    try {
      return Response.json(await run(await mocks.access()));
    } catch (error) {
      const status =
        error instanceof mocks.MeetCallAccessError ? error.status : 500;
      return Response.json({ error: 'failed' }, { status });
    }
  },
}));

import { GET } from './route';

const meeting = { id: 'meeting', ws_id: 'ws', creator_id: 'host' };
const call = () =>
  GET(new Request('https://meet.test/api/meet-call/meeting/ai-usage'), {
    params: Promise.resolve({ meetingId: 'meeting' }),
  });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.classRole.mockResolvedValue({ coHost: false });
  mocks.read.mockResolvedValue({ status: 'credit_source_revoked' });
});

it('refuses participants who neither host nor manage the meeting AI', async () => {
  mocks.access.mockResolvedValue({
    meeting,
    user: { id: 'participant' },
    isHost: false,
  });
  mocks.canAuthorize.mockResolvedValue(false);
  const response = await call();
  expect(response.status).toBe(403);
  expect(mocks.read).not.toHaveBeenCalled();
});

it('serves room admins with the viewer id for personal-balance checks', async () => {
  mocks.access.mockResolvedValue({
    meeting,
    user: { id: 'co-host' },
    isHost: true,
  });
  const response = await call();
  expect(response.status).toBe(200);
  expect(mocks.read).toHaveBeenCalledWith(meeting, 'co-host');
  expect(mocks.canAuthorize).not.toHaveBeenCalled();
});

it('serves the hosting workspace owner who manages meeting AI', async () => {
  mocks.access.mockResolvedValue({
    meeting,
    user: { id: 'owner' },
    isHost: false,
  });
  mocks.canAuthorize.mockResolvedValue(true);
  expect((await call()).status).toBe(200);
});

it('refuses a lobby viewer before reading room data', async () => {
  mocks.access.mockResolvedValue({
    meeting,
    user: { id: 'owner' },
    isHost: false,
    admission: 'lobby',
  });
  mocks.canAuthorize.mockResolvedValue(true);
  expect((await call()).status).toBe(403);
  expect(mocks.read).not.toHaveBeenCalled();
});

it('serves an admitted room admin without workspace AI authority', async () => {
  mocks.access.mockResolvedValue({
    meeting,
    user: { id: 'co-host' },
    isHost: false,
    admission: 'open',
  });
  mocks.canAuthorize.mockResolvedValue(false);
  mocks.classRole.mockResolvedValue({ coHost: true });
  expect((await call()).status).toBe(200);
  expect(mocks.read).toHaveBeenCalledOnce();
});
