import { beforeEach, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({
  enabled: true,
  access: { user: { id: 'user-1' }, isHost: true },
  coHost: vi.fn(),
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
  f.access = { user: { id: 'user-1' }, isHost: true };
  f.coHost.mockResolvedValue({ coHost: false });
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

it('refuses a participant who does not run room activities', async () => {
  f.access = { user: { id: 'user-1' }, isHost: false };
  expect((await call()).status).toBe(403);
  expect(f.list).not.toHaveBeenCalled();
});

it('admits a workspace co-host and refuses an account without Parley access', async () => {
  f.access = { user: { id: 'user-1' }, isHost: false };
  f.coHost.mockResolvedValue({ coHost: true });
  expect((await call()).status).toBe(200);
  f.parleyAccess.mockResolvedValue(false);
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
