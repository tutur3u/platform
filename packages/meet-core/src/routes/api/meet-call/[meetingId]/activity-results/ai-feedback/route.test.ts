import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  draft: vi.fn(),
  consent: vi.fn(),
  allow: vi.fn(() => true),
  options: vi.fn(),
}));

vi.mock('next/server', () => ({ connection: async () => undefined }));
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
vi.mock('../../../../../../features/call/server/activity-results-ai', () => ({
  draftMeetActivityResultFeedback: mocks.draft,
}));
vi.mock('../../../../../../features/call/server/ai-data-consent', () => ({
  requireMeetAiDataConsent: mocks.consent,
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
      run: (access: unknown) => Promise<unknown>,
      options?: unknown
    ) => {
      mocks.options(options);
      try {
        return Response.json(
          await run({
            user: { id: 'actor-1' },
            meeting: { id: meetingId, ws_id: 'ws-1' },
          })
        );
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

const { POST } = await import('./route');

const MEETING = '00000000-0000-4000-8000-0000000000b1';
const RESULT = '00000000-0000-4000-8000-0000000000c1';
const KEY = '00000000-0000-4000-8000-0000000000aa';
const params = { params: Promise.resolve({ meetingId: MEETING }) };

function post(body: unknown, key: string | null = KEY) {
  return POST(
    new Request('https://meet.test', {
      method: 'POST',
      headers: key ? { 'Idempotency-Key': key } : {},
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
    params
  );
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.allow.mockReturnValue(true);
  mocks.draft.mockResolvedValue({ role: 'manager', attempts: [], results: [] });
});

describe('activity results AI feedback route', () => {
  it('drafts with the request id after the AI data consent check', async () => {
    const response = await post({ resultId: RESULT, locale: 'vi' });
    expect(response.status).toBe(200);
    expect(mocks.consent).toHaveBeenCalledWith(expect.any(Request), 'actor-1');
    expect(mocks.draft).toHaveBeenCalledWith(
      expect.objectContaining({ user: { id: 'actor-1' } }),
      { resultId: RESULT, locale: 'vi' },
      KEY
    );
    expect(mocks.options).toHaveBeenCalledWith({ aiRefusals: true });
  });

  it('refuses requests without an idempotency key or with a bad body', async () => {
    expect((await post({ resultId: RESULT }, null)).status).toBe(400);
    expect((await post({ resultId: 'nope' })).status).toBe(400);
    expect((await post({ resultId: RESULT, extra: 1 })).status).toBe(400);
    expect((await post('{')).status).toBe(400);
    expect(mocks.draft).not.toHaveBeenCalled();
  });

  it('stops before any AI work when consent is missing', async () => {
    const { MeetCallAccessError } =
      await import('@tuturuuu/meet-core/features/call/lib/call-access');
    mocks.consent.mockRejectedValue(new MeetCallAccessError(403, 'consent'));
    expect((await post({ resultId: RESULT })).status).toBe(403);
    expect(mocks.draft).not.toHaveBeenCalled();
  });

  it('takes the smaller AI draft rate limit', async () => {
    mocks.allow.mockReturnValue(false);
    expect((await post({ resultId: RESULT })).status).toBe(429);
    expect(mocks.allow).toHaveBeenCalledWith(
      'activity-results-ai',
      expect.any(String),
      expect.any(String)
    );
    expect(mocks.draft).not.toHaveBeenCalled();
  });
});
