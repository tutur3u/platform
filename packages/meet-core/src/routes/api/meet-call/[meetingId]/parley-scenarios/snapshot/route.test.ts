import { beforeEach, describe, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({
  enabled: true,
  access: {
    user: { id: '9b5c036d-d38d-4c12-b8e8-2e0b2b4a2691' },
    meeting: { id: '5e5217de-9bb3-4e20-8d99-526ad3e7e34f' },
    isHost: true,
    eventRoom: undefined as unknown,
  },
  callRoomService: vi.fn(),
  hasParleyAccess: vi.fn(),
  createActivityScenarioSnapshot: vi.fn(),
  readPolicy: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/realtime/meet', () => ({
  get MEET_LIVE_PARLEY_ENABLED() {
    return f.enabled;
  },
}));
vi.mock('@tuturuuu/meet-core/runtime', () => ({ MEETING_APP: 'meet' }));
vi.mock('@tuturuuu/meet-core/features/meeting-ai/server/room-access', () => ({
  readMeetingRoomPolicy: f.readPolicy,
}));
vi.mock('@tuturuuu/meet-core/parley-access', () => ({
  hasParleyAccess: f.hasParleyAccess,
}));
vi.mock('@tuturuuu/meet-core/features/call/lib/call-access', () => {
  class MeetCallAccessError extends Error {
    constructor(
      public status: number,
      message: string,
      public code?: string
    ) {
      super(message);
    }
  }
  return { MeetCallAccessError };
});
vi.mock('@tuturuuu/meet-core/features/call/server/room-service', () => ({
  callRoomService: f.callRoomService,
  roomRoute: async (
    _request: Request,
    _meetingId: string,
    work: (access: typeof f.access) => Promise<unknown>
  ) => {
    try {
      const result = await work(f.access);
      return result instanceof Response ? result : Response.json(result);
    } catch (error) {
      const problem = error as {
        status?: number;
        message?: string;
        code?: string;
      };
      return Response.json(
        { error: problem.message, code: problem.code },
        { status: problem.status ?? 500 }
      );
    }
  },
}));
vi.mock('@tuturuuu/meet-core/scenario/session', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('@tuturuuu/meet-core/scenario/session')
    >();
  return {
    ...actual,
    createActivityScenarioSnapshot: f.createActivityScenarioSnapshot,
  };
});

import {
  ScenarioSessionUnavailableError,
  ScenarioSnapshotConflictError,
} from '@tuturuuu/meet-core/scenario/session';
import { POST } from './route';

const MEETING_ID = '5e5217de-9bb3-4e20-8d99-526ad3e7e34f';
const SCENARIO_ID = '7f2a528e-3bff-40ee-bfda-5b944ad03ed8';
const USER_ID = '9b5c036d-d38d-4c12-b8e8-2e0b2b4a2691';

function post(body: unknown = { scenarioId: SCENARIO_ID }) {
  return POST(
    new Request(
      `https://meet.test/api/meet-call/${MEETING_ID}/parley-scenarios/snapshot`,
      {
        method: 'POST',
        headers: {
          origin: 'https://meet.test',
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
      }
    ),
    { params: Promise.resolve({ meetingId: MEETING_ID }) }
  );
}

describe('POST /api/meet-call/[meetingId]/parley-scenarios/snapshot (INV-02, INV-03, INV-15, INV-17)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    f.enabled = true;
    f.access = {
      user: { id: USER_ID },
      meeting: { id: MEETING_ID },
      isHost: true,
      eventRoom: undefined,
    };
    f.callRoomService.mockResolvedValue({ ok: true, admitted: true });
    f.readPolicy.mockResolvedValue({ ended: false, canReadNotes: true });
    f.hasParleyAccess.mockResolvedValue(true);
    f.createActivityScenarioSnapshot.mockResolvedValue({
      created: true,
      session: {
        meetingId: MEETING_ID,
        scenarioId: SCENARIO_ID,
        revision: 2,
        sessionMode: 'activity',
        createdBy: USER_ID,
        createdAt: '2026-12-07T00:00:00.000Z',
        snapshot: {
          title: 'Negotiation',
          category: 'Sales',
          briefing: 'Public briefing',
          instructions: 'SENTINEL_INSTRUCTIONS_SNAP',
          roles: [
            {
              name: 'Buyer',
              brief: 'SENTINEL_BRIEF_SNAP',
              controller: 'human',
            },
          ],
          rubric: 'SENTINEL_RUBRIC_SNAP',
          enabled: true,
        },
      },
    });
  });

  it('locks an activity snapshot for a seated allowlisted host and returns only the public card (INV-15, INV-17)', async () => {
    const res = await post();
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body).toEqual({
      card: {
        revision: 2,
        title: 'Negotiation',
        category: 'Sales',
        briefing: 'Public briefing',
        roles: [{ name: 'Buyer', controller: 'human' }],
      },
    });
    const text = JSON.stringify(body);
    expect(text).not.toContain('SENTINEL_INSTRUCTIONS_SNAP');
    expect(text).not.toContain('SENTINEL_BRIEF_SNAP');
    expect(text).not.toContain('SENTINEL_RUBRIC_SNAP');
    expect(f.callRoomService).toHaveBeenCalledWith(f.access, {
      action: 'activities.authorize',
      requireSeated: true,
    });
  });

  it('writes the lock epoch before the session row and clears again after it commits', async () => {
    expect((await post()).status).toBe(201);
    const off = {
      shareNotes: false,
      shareNotesAfterMeeting: false,
      publicLinkPreview: false,
    };
    expect(f.readPolicy).toHaveBeenCalledTimes(2);
    expect(f.readPolicy).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        meetingId: MEETING_ID,
        userId: USER_ID,
        isHost: true,
        scenarioSessionMode: null,
      }),
      off
    );
    expect(f.readPolicy).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ scenarioSessionMode: 'activity' }),
      off
    );
    const [epoch, after] = f.readPolicy.mock.invocationCallOrder;
    const insert = f.createActivityScenarioSnapshot.mock
      .invocationCallOrder[0] as number;
    expect(epoch).toBeLessThan(insert);
    expect(insert).toBeLessThan(after as number);
  });

  it('refuses the lock with 503 and inserts nothing when the epoch write fails', async () => {
    f.readPolicy.mockRejectedValue(new Error('meet_room_policy_unavailable'));
    const res = await post();
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({
      code: 'MEET_SCENARIO_UNAVAILABLE',
    });
    expect(f.createActivityScenarioSnapshot).not.toHaveBeenCalled();
  });

  it('keeps the lock when the clear after the commit fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    f.readPolicy
      .mockResolvedValueOnce({ ended: false, canReadNotes: true })
      .mockRejectedValueOnce(new Error('meet_room_policy_unavailable'));
    expect((await post()).status).toBe(201);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it('keeps sharing off but skips the second clear when the lock is refused', async () => {
    f.createActivityScenarioSnapshot.mockRejectedValue(
      new ScenarioSnapshotConflictError('Scenario session already exists')
    );
    expect((await post()).status).toBe(409);
    expect(f.readPolicy).toHaveBeenCalledOnce();
  });

  it('refuses event rooms (INV-03) and non-hosts / co-hosts (INV-15)', async () => {
    f.access.eventRoom = { id: 'ev-1' };
    expect((await post()).status).toBe(403);
    f.access.eventRoom = undefined;
    f.access.isHost = false;
    expect((await post()).status).toBe(403);
    expect(f.createActivityScenarioSnapshot).not.toHaveBeenCalled();
  });

  it('fails closed 503 on 42703/outage (INV-02) and 409 on already-locked 23505 (INV-03)', async () => {
    f.createActivityScenarioSnapshot.mockRejectedValueOnce(
      new ScenarioSnapshotConflictError()
    );
    expect((await post()).status).toBe(409);

    f.createActivityScenarioSnapshot.mockRejectedValueOnce(
      new ScenarioSessionUnavailableError('Scenario snapshot unavailable')
    );
    expect((await post()).status).toBe(503);

    f.hasParleyAccess.mockRejectedValueOnce(new Error('auth outage'));
    expect((await post()).status).toBe(503);
  });

  it('refuses unseated or ended room via activities.authorize requireSeated (INV-15)', async () => {
    const { MeetCallAccessError } =
      await import('@tuturuuu/meet-core/features/call/lib/call-access');
    f.callRoomService.mockRejectedValueOnce(
      new MeetCallAccessError(403, 'Forbidden')
    );
    expect((await post()).status).toBe(403);
    f.callRoomService.mockRejectedValueOnce(
      new MeetCallAccessError(409, 'Ended')
    );
    expect((await post()).status).toBe(409);
  });
});
