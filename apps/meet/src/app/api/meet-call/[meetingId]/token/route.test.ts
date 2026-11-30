import { verifyMeetRealtimeToken } from '@tuturuuu/realtime/meet/token';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  access: vi.fn(),
  capacity: vi.fn(),
  locale: vi.fn(),
  duration: vi.fn(),
}));
vi.mock('@tuturuuu/meet-core/features/call/lib/meeting-duration', () => ({
  getHostMeetingDurationSeconds: mocks.duration,
  getParticipantStreamTier: async () => 'paid',
}));
vi.mock('@tuturuuu/utils/meet-classroom-policy', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@tuturuuu/utils/meet-classroom-policy')
  >()),
  getMeetRoomCapacityLimits: mocks.capacity,
}));
vi.mock('@tuturuuu/meet-core/features/workspace-settings/server', () => ({
  readWorkspaceMeetSettings: async () => ({
    roomDefaults: {},
    roomMiraEnabled: true,
    revision: 0,
    updatedAt: null,
  }),
}));
vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/satellite/constants', () => ({
  LOCALE_COOKIE_NAME: 'NEXT_LOCALE',
}));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: mocks.locale }),
}));
vi.mock('next-intl/server', () => ({
  getTranslations:
    async ({ locale }: { locale: string }) =>
    () =>
      locale === 'vi' ? 'Khách' : 'Guest',
}));
vi.mock('@tuturuuu/meet-core/features/call/lib/call-access', () => ({
  getMeetCallAccess: mocks.access,
  MeetCallAccessError: class extends Error {
    constructor(
      public status: number,
      message: string
    ) {
      super(message);
    }
  },
}));

import { MeetCallAccessError } from '@tuturuuu/meet-core/features/call/lib/call-access';
import { POST } from './route';

const id = '00000000-0000-4000-8000-000000000001';
const context = { params: Promise.resolve({ meetingId: id }) };
const secret = 'meet-guest-refresh-test-secret';
function request(origin = 'https://meet.tuturuuu.com') {
  return new Request(`https://meet.tuturuuu.com/api/meet-call/${id}/token`, {
    method: 'POST',
    headers: { origin },
  });
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.duration.mockResolvedValue(36000);
  mocks.capacity.mockResolvedValue({ maxPublishers: 50, maxViewers: 50 });
  vi.stubEnv('MEET_REALTIME_TOKEN_SECRET', secret);
  mocks.access.mockResolvedValue({
    user: { id, email: 'external@example.com' },
    meeting: {
      id,
      ws_id: id,
      creator_id: '00000000-0000-4000-8000-000000000002',
    },
    isHost: false,
    canReadWorkspace: false,
    admission: 'lobby',
    displayName: 'Guest Display Name',
    workspaceSlug: 'workspace',
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('refreshes an external guest as a lobby speaker for this meeting only', async () => {
  const response = await POST(request(), context);
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  const { token } = await response.json();
  const payload = verifyMeetRealtimeToken(token, secret);
  // A signed-in person outside the workspace never gets its account id as the
  // connection id the room shows to guests.
  expect(payload?.userId).not.toBe(id);
  expect(payload).toMatchObject({
    admission: 'lobby',
    limits: expect.objectContaining({
      maxRoomDurationSeconds: 36000,
      maxPublishers: 50,
      maxViewers: 50,
    }),
    role: 'speaker',
    displayName: 'Guest Display Name',
    meetingId: id,
    wsId: id,
    accountId: id,
  });
  expect(mocks.access).toHaveBeenCalledWith(id, 'Guest');
  expect(mocks.capacity).toHaveBeenCalledExactlyOnceWith({
    meetingId: id,
    wsId: id,
    mode: 'call',
    parley: false,
  });
  expect(mocks.duration).toHaveBeenCalledWith(
    '00000000-0000-4000-8000-000000000002'
  );
});

it('keeps the host out of the lobby', async () => {
  mocks.access.mockResolvedValue({
    user: { id },
    meeting: {
      id,
      ws_id: id,
      creator_id: '00000000-0000-4000-8000-000000000002',
    },
    isHost: true,
    canReadWorkspace: true,
    admission: 'open',
    displayName: 'Host Display Name',
    workspaceSlug: 'personal',
  });
  const { token } = await (await POST(request(), context)).json();
  expect(verifyMeetRealtimeToken(token, secret)).toMatchObject({
    admission: 'open',
    role: 'host',
    // Stream ceilings follow the participant's own plan, signed in.
    limits: expect.objectContaining({
      stream: expect.objectContaining({
        tier: 'paid',
        screen: expect.objectContaining({ maxHeight: 1440 }),
      }),
    }),
  });
});

it('rejects cross-origin refreshes before checking access', async () => {
  expect((await POST(request('https://other.example'), context)).status).toBe(
    403
  );
  expect(mocks.access).not.toHaveBeenCalled();
});

it('rechecks authorization on every refresh', async () => {
  mocks.access.mockRejectedValue(
    new MeetCallAccessError(401, 'Sign in to join')
  );
  expect((await POST(request(), context)).status).toBe(401);
});

it('preserves the Vietnamese fallback locale during refresh', async () => {
  mocks.locale.mockReturnValue({ value: 'vi' });
  await POST(request(), context);
  expect(mocks.access).toHaveBeenCalledWith(id, 'Khách');
});

it.each([false, true])(
  'reports a retryable outage without granting a device session (timeout: %s)',
  async (timeout) => {
    const fetchDeviceCheck = timeout
      ? vi.fn().mockRejectedValue(new DOMException('timeout', 'TimeoutError'))
      : vi.fn().mockResolvedValue(new Response('blocked', { status: 403 }));
    vi.stubGlobal('fetch', fetchDeviceCheck);
    const req = new Request(
      `https://meet.tuturuuu.com/api/meet-call/${id}/token`,
      {
        method: 'POST',
        headers: {
          origin: 'https://meet.tuturuuu.com',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ deviceId: id }),
      }
    );
    const response = await POST(req, context);
    expect(fetchDeviceCheck).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ pathname: '/room-device' }),
      expect.objectContaining({ method: 'POST' })
    );
    expect(response.status).toBe(503);
    expect(response.headers.get('Retry-After')).toBe('2');
    expect(await response.json()).toEqual({
      error: 'Meeting connection unavailable',
      code: 'MEET_REALTIME_UNAVAILABLE',
    });
  }
);
