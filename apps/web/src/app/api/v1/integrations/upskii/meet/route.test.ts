import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from './route';

const mocks = vi.hoisted(() => ({
  access: vi.fn(),
  run: vi.fn(),
  config: vi.fn(),
  admin: vi.fn(),
  user: { id: 'session-user' },
}));
vi.mock('@tuturuuu/meet-core/features/call/lib/call-access', () => ({
  getMeetCallAccessForUser: mocks.access,
  MeetCallAccessError: class extends Error {},
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.admin,
}));
vi.mock('@/lib/api-auth', () => ({
  withSessionAuth:
    (handler: (request: NextRequest, context: unknown) => unknown) =>
    (request: NextRequest) =>
      handler(request, { user: mocks.user }),
}));
vi.mock('@/lib/integrations/upskii/access', () => ({
  jsonNoStore: (body: unknown, init?: ResponseInit) =>
    NextResponse.json(body, init),
}));
vi.mock('@/lib/integrations/upskii/native-meet', () => ({
  runUpskiiNative: mocks.run,
  upskiiNativeConfig: mocks.config,
}));

const meetingId = 'a14199b1-d213-4aeb-a9f7-d74cd279c857';
const input = {
  meetingId,
  presentationKey: 'activity-1',
  operation: { action: 'state' },
};
const post = (body: unknown, origin = 'https://tuturuuu.com') =>
  POST(
    new NextRequest('https://tuturuuu.com/api/v1/integrations/upskii/meet', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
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

  it('derives the actor from the authenticated session', async () => {
    expect((await post(input)).status).toBe(200);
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
