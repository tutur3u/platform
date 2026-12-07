import { beforeEach, describe, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({
  enabled: true,
  access: {
    user: { id: '9b5c036d-d38d-4c12-b8e8-2e0b2b4a2691' },
    meeting: { id: '5e5217de-9bb3-4e20-8d99-526ad3e7e34f' },
    isHost: true,
    scenarioRoom: true,
  },
  resolveMeetClassRole: vi.fn(),
  callRoomService: vi.fn(),
  hasParleyAccess: vi.fn(),
  getScenarioSession: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('next/server', () => ({ connection: async () => undefined }));
vi.mock('@tuturuuu/realtime/meet', () => ({
  get MEET_LIVE_PARLEY_ENABLED() {
    return f.enabled;
  },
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
vi.mock('@tuturuuu/meet-core/features/call/server/class-role', () => ({
  resolveMeetClassRole: f.resolveMeetClassRole,
}));
vi.mock('@tuturuuu/meet-core/features/call/server/room-service', () => ({
  callRoomService: f.callRoomService,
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
vi.mock('../../../../../parley-access', () => ({
  hasParleyAccess: f.hasParleyAccess,
}));
vi.mock('../../../../../scenario/session', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../../scenario/session')>();
  return {
    ...actual,
    getScenarioSession: f.getScenarioSession,
  };
});

import { GET } from './route';

const MEETING_ID = '5e5217de-9bb3-4e20-8d99-526ad3e7e34f';
const SCENARIO_ID = '7f2a528e-3bff-40ee-bfda-5b944ad03ed8';
const USER_ID = '9b5c036d-d38d-4c12-b8e8-2e0b2b4a2691';

const call = () =>
  GET(new Request(`https://meet.test/api/meet-call/${MEETING_ID}/scenario`), {
    params: Promise.resolve({ meetingId: MEETING_ID }),
  });

describe('GET /api/meet-call/[meetingId]/scenario (INV-15, INV-17)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    f.enabled = true;
    f.access = {
      user: { id: USER_ID },
      meeting: { id: MEETING_ID },
      isHost: true,
      scenarioRoom: true,
    };
    f.resolveMeetClassRole.mockResolvedValue({ coHost: false });
    f.callRoomService.mockResolvedValue({ ok: true, admitted: true });
    f.hasParleyAccess.mockResolvedValue(true);
    f.getScenarioSession.mockResolvedValue({
      meetingId: MEETING_ID,
      scenarioId: SCENARIO_ID,
      revision: 3,
      sessionMode: 'dedicated',
      createdBy: USER_ID,
      createdAt: '2026-12-07T00:00:00.000Z',
      snapshot: {
        title: 'Escalation call',
        category: 'Support',
        briefing: 'Public summary only.',
        instructions: 'SENTINEL_CARD_INSTRUCTIONS',
        roles: [
          {
            name: 'Customer',
            brief: 'SENTINEL_CARD_BRIEF',
            controller: 'human',
          },
          {
            name: 'Agent',
            brief: 'SENTINEL_CARD_REF',
            controller: 'ai',
          },
        ],
        rubric: 'SENTINEL_CARD_RUBRIC',
        enabled: true,
      },
    });
  });

  it('returns the public card only and strips every private sentinel (INV-17)', async () => {
    const res = await call();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      revision: 3,
      title: 'Escalation call',
      category: 'Support',
      briefing: 'Public summary only.',
      roles: [
        { name: 'Customer', controller: 'human' },
        { name: 'Agent', controller: 'ai' },
      ],
    });
    const text = JSON.stringify(body);
    expect(text).not.toContain('SENTINEL_CARD_INSTRUCTIONS');
    expect(text).not.toContain('SENTINEL_CARD_BRIEF');
    expect(text).not.toContain('SENTINEL_CARD_REF');
    expect(text).not.toContain('SENTINEL_CARD_RUBRIC');
    expect(f.callRoomService).toHaveBeenCalledWith(
      f.access,
      { action: 'activities.authorize', requireSeated: true },
      undefined
    );
  });

  it('requires seated activities.authorize for co-hosts and refuses departed co-hosts (INV-15)', async () => {
    f.access.isHost = false;
    f.resolveMeetClassRole.mockResolvedValue({ coHost: true });
    expect((await call()).status).toBe(200);
    expect(f.callRoomService).toHaveBeenCalledWith(
      f.access,
      { action: 'activities.authorize', requireSeated: true },
      { coHost: true }
    );

    const { MeetCallAccessError } =
      await import('@tuturuuu/meet-core/features/call/lib/call-access');
    f.callRoomService.mockRejectedValueOnce(
      new MeetCallAccessError(403, 'Forbidden')
    );
    expect((await call()).status).toBe(403);
  });

  it('fails closed 503 on Parley access or session lookup outages (INV-15)', async () => {
    f.hasParleyAccess.mockRejectedValueOnce(new Error('auth down'));
    expect((await call()).status).toBe(503);

    f.getScenarioSession.mockRejectedValueOnce(new Error('db down'));
    expect((await call()).status).toBe(503);
  });
});
