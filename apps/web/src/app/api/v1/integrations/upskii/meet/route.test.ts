import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from './route';

const mocks = vi.hoisted(() => ({
  access: vi.fn(),
  run: vi.fn(),
  config: vi.fn(),
  admin: vi.fn(),
  user: { id: 'session-user' },
  authOptions: undefined as unknown,
}));
vi.mock('@tuturuuu/meet-core/features/call/lib/call-access', () => ({
  getMeetCallAccessForUser: mocks.access,
  MeetCallAccessError: class extends Error {},
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.admin,
}));
vi.mock('@/lib/api-auth', () => ({
  withSessionAuth: (
    handler: (request: NextRequest, context: unknown) => unknown,
    options: unknown
  ) => {
    mocks.authOptions = options;
    return (request: NextRequest) => handler(request, { user: mocks.user });
  },
}));
vi.mock('@/lib/integrations/upskii/access', () => ({
  jsonNoStore: (body: unknown, init?: ResponseInit) =>
    NextResponse.json(body, init),
}));
vi.mock('@/lib/integrations/upskii/native-meet', () => ({
  runUpskiiNative: mocks.run,
  upskiiNativeConfig: mocks.config,
}));

vi.mock('@/lib/integrations/upskii/native-meet-guest', () => ({
  hasUpskiiLiveGuestCookie: () => false,
  runUpskiiLiveGuestRequest: vi.fn(),
}));
vi.mock('@tuturuuu/meet-core/features/call/server/class-role', () => ({
  resolveMeetClassRole: vi.fn(),
}));

const meetingId = 'a14199b1-d213-4aeb-a9f7-d74cd279c857';
const input = {
  meetingId,
  presentationKey: 'activity-1',
  operation: { action: 'state' },
};
const post = (
  body: unknown,
  origin: string | null = 'https://tuturuuu.com',
  fetchSite?: string
) =>
  POST(
    new NextRequest('https://tuturuuu.com/api/v1/integrations/upskii/meet', {
      method: 'POST',
      headers: {
        ...(origin === null ? {} : { origin }),
        ...(fetchSite === undefined ? {} : { 'sec-fetch-site': fetchSite }),
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    })
  );

beforeEach(() => {
  vi.resetAllMocks();
  mocks.config.mockReturnValue({ secret: 'fixture' });
  mocks.access.mockResolvedValue({
    user: mocks.user,
    meeting: { id: meetingId },
  });
  mocks.admin.mockResolvedValue({});
  mocks.run.mockResolvedValue({
    content: { kind: 'not_member' },
    requests: [],
  });
});

describe('POST /api/v1/integrations/upskii/meet', () => {
  it('closes the route while disabled and rejects a foreign browser origin', async () => {
    mocks.config.mockReturnValueOnce(null);
    expect((await post(input)).status).toBe(404);
    expect((await post(input, 'https://evil.example')).status).toBe(403);
    expect(mocks.access).not.toHaveBeenCalled();
    expect(mocks.run).not.toHaveBeenCalled();
  });

  it('rejects injected class and actor IDs at the body boundary', async () => {
    expect((await post({ ...input, classId: 'forged' })).status).toBe(400);
    expect(
      (
        await post({
          ...input,
          operation: { action: 'join', userId: 'forged' },
        })
      ).status
    ).toBe(400);
    expect(mocks.run).not.toHaveBeenCalled();
  });

  it.each([
    ['https://meet.tuturuuu.com', 'same-site'],
    ['https://meet.tuturuuu.com', 'same-origin'],
    ['https://meet.tuturuuu.com', undefined],
    ['https://tuturuuu.com', 'same-origin'],
  ])(
    'allows an exact Meet browser origin %s with %s metadata',
    async (origin, site) => {
      expect((await post(input, origin, site)).status).toBe(200);
    }
  );

  it.each([
    ['https://meet.tuturuuu.com', 'Cross-Site'],
    ['https://meet.tuturuuu.com', 'none'],
    ['https://meet.tuturuuu.com', 'unexpected'],
    ['https://meet.tuturuuu.com:443', undefined],
    ['https://drive.tuturuuu.com', 'same-site'],
    ['https://evil.example', 'same-origin'],
    [null, 'same-origin'],
  ])('rejects invalid proof %s with %s metadata', async (origin, site) => {
    expect((await post(input, origin, site)).status).toBe(403);
    expect(mocks.access).not.toHaveBeenCalled();
  });

  it('rejects non-finite wire values and duplicate answers before dispatch', async () => {
    for (const answers of [
      [{ questionId: 'q1', value: null }],
      [
        { questionId: 'q1', value: 1 },
        { questionId: 'q1', value: 2 },
      ],
      [{ questionId: 'q1', value: ['a', 'a'] }],
    ]) {
      expect(
        (
          await post({
            ...input,
            operation: { action: 'submit', attemptId: 'a1', answers },
          })
        ).status
      ).toBe(400);
    }
    expect(mocks.run).not.toHaveBeenCalled();
  });

  it('derives the actor from the authenticated session', async () => {
    expect((await post(input)).status).toBe(200);
    expect(mocks.authOptions).toMatchObject({
      allowAppSessionAuth: { targetApp: 'meet' },
      preferSupabaseSessionAuth: true,
    });
    expect(mocks.access).toHaveBeenCalledWith(
      meetingId,
      'Participant',
      mocks.user
    );
    expect(mocks.run).toHaveBeenCalledWith(
      expect.objectContaining({
        access: { user: mocks.user, meeting: { id: meetingId } },
        operation: { action: 'state' },
        presentationKey: 'activity-1',
      })
    );
  });
});
