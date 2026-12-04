import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  class MeetCallAccessError extends Error {
    constructor(
      readonly status: number,
      message: string,
      readonly code?: string
    ) {
      super(message);
    }
  }
  return {
    MeetCallAccessError,
    guestAccess: vi.fn(),
    signedInAccess: vi.fn(),
    getUserById: vi.fn(),
    isStaffSession: vi.fn(),
    session: vi.fn(),
  };
});
vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/meet-core/features/call/lib/call-access', () => ({
  MeetCallAccessError: mocks.MeetCallAccessError,
  getMeetCallAccess: mocks.signedInAccess,
}));
vi.mock('@tuturuuu/meet-core/runtime', () => ({ MEETING_APP: 'meet' }));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    auth: { admin: { getUserById: mocks.getUserById } },
  }),
}));
vi.mock('@tuturuuu/utils/email/staff-session', () => ({
  isVerifiedTuturuuuStaffSession: mocks.isStaffSession,
}));
vi.mock('@tuturuuu/meet-core/features/call/lib/guest-access', () => ({
  getMeetGuestCallAccess: mocks.guestAccess,
}));
vi.mock('@tuturuuu/meet-core/features/call/lib/call-session', () => ({
  getMeetCallSession: mocks.session,
}));
vi.mock('@tuturuuu/meet-core/features/call/server/class-role', () => ({
  resolveMeetClassRole: async () => ({
    coHost: false,
    participantKind: 'guest',
  }),
}));
vi.mock('@tuturuuu/meet-core/features/call/lib/meeting-duration', () => ({
  getHostMeetingDurationSeconds: async () => 3600,
  getParticipantStreamTier: async () => 'free',
}));
vi.mock('@tuturuuu/satellite/constants', () => ({
  LOCALE_COOKIE_NAME: 'NEXT_LOCALE',
}));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => ({ value: 'signed-guest' }) }),
}));
vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => key,
}));

import { POST } from './route';

const meetingId = '7f2a528e-3bff-40ee-bfda-5b944ad03ed8';
const params = { params: Promise.resolve({ meetingId }) };
const request = () =>
  new Request(`https://meet.test/api/meet-call/${meetingId}/token`, {
    method: 'POST',
    headers: {
      origin: 'https://meet.test',
      'content-type': 'application/json',
    },
    body: '{}',
  });

function guest(verified: boolean) {
  return {
    guest: true,
    ...(verified ? { turnstileVerified: true } : {}),
    user: { id: '9b5c036d-d38d-4c12-b8e8-2e0b2b4a2691' },
    meeting: { id: meetingId, ws_id: 'ws', creator_id: 'host' },
    isHost: false,
    displayName: 'Guest',
    avatarUrl: undefined,
    admission: 'lobby',
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.signedInAccess.mockRejectedValue(
    new mocks.MeetCallAccessError(401, 'Sign in')
  );
  mocks.session.mockResolvedValue({
    token: 't',
    realtimeUrl: 'wss://rt.test/realtime',
  });
});

it.each([
  ['a full workspace member', true, true],
  ['a workspace guest', false, false],
])(
  'asks for the member claim only for %s',
  async (_, canReadWorkspace, fullMember) => {
    mocks.signedInAccess.mockResolvedValue({
      ...guest(false),
      admission: 'open',
      canReadWorkspace,
    });
    expect((await POST(request(), params)).status).toBe(200);
    expect(mocks.session.mock.calls[0]?.[0]).toMatchObject({ fullMember });
  }
);

it('never asks for the member claim for an anonymous guest', async () => {
  mocks.guestAccess.mockResolvedValue({
    ...guest(true),
    canReadWorkspace: false,
  });
  expect((await POST(request(), params)).status).toBe(200);
  expect(mocks.session.mock.calls[0]?.[0]).toMatchObject({
    fullMember: false,
  });
});

it('carries a verified guest session into the realtime token', async () => {
  mocks.guestAccess.mockResolvedValue(guest(true));
  const response = await POST(request(), params);
  expect(response.status).toBe(200);
  expect(mocks.session).toHaveBeenCalledWith(
    expect.objectContaining({ guest: true, guestTurnstileVerified: true })
  );
});

it('leaves an unverified guest unverified', async () => {
  mocks.guestAccess.mockResolvedValue(guest(false));
  await POST(request(), params);
  expect(mocks.session.mock.calls[0]?.[0]).not.toHaveProperty(
    'guestTurnstileVerified'
  );
});

it('passes the exact request headers to the guest access boundary before minting', async () => {
  mocks.guestAccess.mockResolvedValue(null);
  const req = request();
  const result = await POST(req, params);
  expect(result.status).toBe(401);
  expect(mocks.guestAccess).toHaveBeenCalledWith(
    meetingId,
    'signed-guest',
    req.headers
  );
  expect(mocks.session).not.toHaveBeenCalled();
});

it('propagates QA analytics and billing exclusion claims into the realtime token', async () => {
  mocks.guestAccess.mockResolvedValue({
    ...guest(true),
    qaTest: true,
    qaTag: 'qa-meet-guest:abcd1234',
    excludeAnalytics: true,
    excludeBilling: true,
  });
  const response = await POST(request(), params);
  expect(response.status).toBe(200);
  expect(mocks.session).toHaveBeenCalledWith(
    expect.objectContaining({
      guest: true,
      guestTurnstileVerified: true,
      qaTest: true,
      qaTag: 'qa-meet-guest:abcd1234',
      excludeAnalytics: true,
      excludeBilling: true,
    })
  );
});

afterEach(() => {
  vi.unstubAllEnvs();
});

it.each([
  { audio: false, host: false, event: false, verified: true, lookup: false },
  { audio: true, host: false, event: false, verified: true, lookup: true },
  { audio: false, host: true, event: false, verified: true, lookup: true },
  { audio: true, host: true, event: false, verified: false, lookup: true },
  { audio: false, host: true, event: true, verified: true, lookup: false },
  { audio: true, host: true, event: true, verified: true, lookup: true },
])(
  'checks staff only when needed (audio: $audio, host: $host, event: $event, verified: $verified)',
  async ({ audio, host, event, verified, lookup }) => {
    vi.stubEnv('MEET_SAME_ROOM_AUDIO_ENABLED', String(audio));
    const user = { id: 'staff-1', email: 'staff@tuturuuu.com' };
    mocks.signedInAccess.mockResolvedValue({
      ...guest(false),
      isHost: host,
      user,
      eventRoom: event ? { waitingRoom: true } : undefined,
    });
    mocks.getUserById.mockResolvedValue({ data: { user }, error: null });
    mocks.isStaffSession.mockReturnValue(verified);

    expect((await POST(request(), params)).status).toBe(200);
    expect(mocks.getUserById.mock.calls).toEqual(lookup ? [[user.id]] : []);
    const claims = mocks.session.mock.calls[0]?.[0];
    expect(claims?.eventHost).toBe(
      host && !event && verified ? true : undefined
    );
    expect(claims?.sameRoomAudioStaff).toBe(
      lookup && verified ? true : undefined
    );
  }
);

it('returns the host-plan refusal code when the classroom policy refuses the mint', async () => {
  mocks.signedInAccess.mockResolvedValue({
    ...guest(false),
    admission: 'open',
    canReadWorkspace: true,
  });
  mocks.session.mockRejectedValue(
    new mocks.MeetCallAccessError(
      403,
      'Free meetings require a verified @tuturuuu.com host',
      'MEET_HOST_PLAN_REQUIRED'
    )
  );
  const response = await POST(request(), params);
  expect(response.status).toBe(403);
  expect(await response.json()).toMatchObject({
    code: 'MEET_HOST_PLAN_REQUIRED',
  });
});

it('codes a cross-origin token request as an origin refusal', async () => {
  const response = await POST(
    new Request(`https://meet.test/api/meet-call/${meetingId}/token`, {
      method: 'POST',
      headers: { origin: 'https://evil.test' },
      body: '{}',
    }),
    params
  );
  expect(response.status).toBe(403);
  expect(await response.json()).toEqual({
    code: 'MEET_ORIGIN_REJECTED',
    error: 'Invalid origin',
  });
  expect(mocks.signedInAccess).not.toHaveBeenCalled();
});
