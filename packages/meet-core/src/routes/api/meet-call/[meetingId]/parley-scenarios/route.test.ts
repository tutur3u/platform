import { beforeEach, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({
  enabled: true,
  access: {
    user: { id: 'user-1' },
    isHost: true,
    eventRoom: undefined as unknown,
  },
  coHost: vi.fn(),
  roomService: vi.fn(),
  parleyAccess: vi.fn(),
  list: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('next/server', () => ({ connection: async () => undefined }));
vi.mock('@tuturuuu/realtime/meet', () => ({
  get MEET_LIVE_PARLEY_ENABLED() {
    return f.enabled;
  },
}));
vi.mock('@tuturuuu/meet-core/runtime', () => ({ MEETING_APP: 'meet' }));
vi.mock('@tuturuuu/meet-core/features/call/lib/call-access', () => {
  class MeetCallAccessError extends Error {
    constructor(
      public status: number,
      message: string
    ) {
      super(message);
    }
  }
  return { MeetCallAccessError };
});
vi.mock('@tuturuuu/meet-core/features/call/server/class-role', () => ({
  resolveMeetClassRole: f.coHost,
}));
vi.mock('@tuturuuu/meet-core/parley-access', () => ({
  hasParleyAccess: f.parleyAccess,
}));
vi.mock('@tuturuuu/meet-core/parley/repository', () => ({
  listScenarios: f.list,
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

import { GET, MEET_PARLEY_SCENARIO_LIMIT } from './route';

const call = () =>
  GET(new Request('https://meet.test/api'), {
    params: Promise.resolve({ meetingId: 'meeting-1' }),
  });

beforeEach(() => {
  vi.clearAllMocks();
  f.enabled = true;
  f.access = { user: { id: 'user-1' }, isHost: true, eventRoom: undefined };
  f.coHost.mockResolvedValue({ coHost: false });
  f.roomService.mockResolvedValue({ ok: true, admitted: true });
  f.parleyAccess.mockResolvedValue(true);
  f.list.mockResolvedValue([
    {
      id: 's1',
      title: 'Negotiation',
      category: 'Sales',
      briefing: 'Public',
      revision: 2,
      roles: [{ name: 'Buyer', controller: 'human', brief: '' }],
    },
  ]);
});

it('is not served while the flag is off', async () => {
  f.enabled = false;
  expect((await call()).status).toBe(404);
  expect(f.list).not.toHaveBeenCalled();
});

it('returns public scenario fields to a host with Parley access', async () => {
  const response = await call();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    scenarios: [
      {
        id: 's1',
        title: 'Negotiation',
        category: 'Sales',
        briefing: 'Public',
        roles: [{ name: 'Buyer', controller: 'human' }],
      },
    ],
  });
  expect(f.parleyAccess).toHaveBeenCalledWith('user-1');
});

it('INV-15: refuses a non-seated or non-manager participant via activities.authorize(requireSeated: true)', async () => {
  f.access = { user: { id: 'user-1' }, isHost: false, eventRoom: undefined };
  f.coHost.mockResolvedValueOnce({ coHost: false });
  expect((await call()).status).toBe(403);
  expect(f.list).not.toHaveBeenCalled();

  // Departed co-host: workspace coHost is true, but seated DO check fails closed 403.
  const { MeetCallAccessError } =
    await import('@tuturuuu/meet-core/features/call/lib/call-access');
  f.coHost.mockResolvedValueOnce({ coHost: true });
  f.roomService.mockRejectedValueOnce(
    new MeetCallAccessError(403, 'Host or co-host only')
  );
  expect((await call()).status).toBe(403);
  expect(f.roomService).toHaveBeenCalledWith(
    f.access,
    {
      action: 'activities.authorize',
      requireSeated: true,
    },
    { coHost: true }
  );
  expect(f.list).not.toHaveBeenCalled();
});

it('INV-15: admits a seated co-host and refuses event rooms, missing Parley access, or auth outages', async () => {
  f.access = { user: { id: 'user-1' }, isHost: false, eventRoom: undefined };
  f.coHost.mockResolvedValue({ coHost: true });
  f.roomService.mockResolvedValue({ ok: true, admitted: true });
  expect((await call()).status).toBe(200);
  expect(f.roomService).toHaveBeenCalledWith(
    f.access,
    {
      action: 'activities.authorize',
      requireSeated: true,
    },
    { coHost: true }
  );

  f.parleyAccess.mockResolvedValueOnce(false);
  expect((await call()).status).toBe(403);

  f.parleyAccess.mockRejectedValueOnce(new Error('auth outage'));
  expect((await call()).status).toBe(503);

  f.access = {
    user: { id: 'user-1' },
    isHost: true,
    eventRoom: { meeting_id: 'meeting-1' },
  };
  expect((await call()).status).toBe(403);
});

it('bounds the list it returns', async () => {
  f.list.mockResolvedValue(
    Array.from({ length: MEET_PARLEY_SCENARIO_LIMIT + 5 }, (_, index) => ({
      id: `s${index}`,
      title: 'T',
      category: 'C',
      briefing: '',
      revision: 1,
      roles: [],
    }))
  );
  const body = (await (await call()).json()) as { scenarios: unknown[] };
  expect(body.scenarios).toHaveLength(MEET_PARLEY_SCENARIO_LIMIT);
});
