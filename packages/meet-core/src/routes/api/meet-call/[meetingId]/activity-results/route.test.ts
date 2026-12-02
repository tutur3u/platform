import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  allow: vi.fn(() => true),
}));

vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/meet-core/features/call/lib/call-access', () => ({
  MeetCallAccessError: class MeetCallAccessError extends Error {
    constructor(
      public status: number,
      message: string
    ) {
      super(message);
    }
  },
}));
vi.mock('next/server', () => ({ connection: async () => undefined }));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    schema: () => ({ rpc: mocks.rpc }),
  }),
}));
vi.mock('@tuturuuu/realtime/meet', () => ({
  allowMeetActorAction: mocks.allow,
}));
vi.mock('@tuturuuu/meet-core/features/call/server/room-service', async () => {
  const { MeetCallAccessError } =
    await import('@tuturuuu/meet-core/features/call/lib/call-access');
  return {
    roomRoute: async (
      _request: Request,
      meetingId: string,
      run: (access: unknown) => Promise<unknown>
    ) => {
      try {
        const body = await run({
          user: { id: 'actor-1' },
          meeting: { id: meetingId, ws_id: 'ws-1' },
        });
        return Response.json(body);
      } catch (error) {
        if (error instanceof MeetCallAccessError)
          return Response.json(
            { error: error.message },
            { status: error.status }
          );
        throw error;
      }
    },
  };
});

const { GET, POST } = await import('./route');

const MEETING = '00000000-0000-4000-8000-0000000000b1';
const RESULT = '00000000-0000-4000-8000-0000000000c1';
const params = { params: Promise.resolve({ meetingId: MEETING }) };
const empty = { role: 'participant', attempts: [], results: [] };

function post(body: unknown) {
  return POST(
    new Request(`https://meet.test/api/meet-call/${MEETING}/activity-results`, {
      method: 'POST',
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
    params
  );
}

beforeEach(() => {
  mocks.rpc.mockReset();
  mocks.allow.mockReset();
  mocks.allow.mockReturnValue(true);
});

describe('activity results route', () => {
  it('reads results for the signed-in actor only', async () => {
    mocks.rpc.mockResolvedValue({ data: empty, error: null });
    const response = await GET(new Request('https://meet.test'), params);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(empty);
    expect(mocks.rpc).toHaveBeenCalledWith('list_meet_activity_results', {
      p_actor_id: 'actor-1',
      p_meeting_id: MEETING,
    });
  });

  it('refuses a payload that does not match the contract', async () => {
    mocks.rpc.mockResolvedValue({
      data: { role: 'manager', attempts: 'x', results: [] },
      error: null,
    });
    const response = await GET(new Request('https://meet.test'), params);
    expect(response.status).toBe(500);
  });

  it('rejects malformed actions before any RPC', async () => {
    for (const body of [
      '{',
      { action: 'grade', resultId: RESULT, revision: 0, score: 101 },
      { action: 'grade', resultId: RESULT, revision: 0, score: 5, actor: 'x' },
      { action: 'delete', resultId: RESULT },
    ]) {
      const response = await post(body);
      expect(response.status).toBe(400);
    }
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('maps database refusals to client statuses', async () => {
    for (const [code, status] of [
      ['42501', 403],
      ['55000', 409],
      ['40001', 409],
      ['P0002', 404],
      ['XX000', 500],
    ] as const) {
      mocks.rpc.mockResolvedValueOnce({ data: null, error: { code } });
      const response = await post({
        action: 'grade',
        resultId: RESULT,
        revision: 1,
        score: 50,
      });
      expect(response.status).toBe(status);
    }
  });

  it('grades with the read revision and drops feedback when clearing a mark', async () => {
    mocks.rpc.mockResolvedValue({ data: empty, error: null });
    await post({
      action: 'grade',
      resultId: RESULT,
      revision: 3,
      score: null,
      feedback: 'ignored',
    });
    expect(mocks.rpc).toHaveBeenNthCalledWith(1, 'grade_meet_activity_result', {
      p_actor_id: 'actor-1',
      p_result_id: RESULT,
      p_revision: 3,
      p_score: null,
      p_feedback: null,
    });
    expect(mocks.rpc).toHaveBeenNthCalledWith(
      2,
      'list_meet_activity_results',
      expect.objectContaining({ p_actor_id: 'actor-1' })
    );
  });

  it('rate limits per actor and meeting', async () => {
    mocks.allow.mockReturnValue(false);
    const response = await GET(new Request('https://meet.test'), params);
    expect(response.status).toBe(429);
    expect(mocks.allow).toHaveBeenCalledWith(
      'activity-results',
      'actor-1',
      `ws-1:${MEETING}`
    );
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
