import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(),
}));

const mocks = vi.hoisted(() => ({
  resolveMeetGuestJoin: vi.fn(),
  checkMeetGuestJoinLimit: vi.fn(),
  verifyTurnstileToken: vi.fn(),
  cookies: vi.fn(),
}));

vi.mock('@tuturuuu/cloudflare/turnstile/server', () => ({
  // A forwarding-header address the routes must never key on.
  extractTurnstileRemoteIp: () => '198.51.100.66',
  verifyTurnstileToken: mocks.verifyTurnstileToken,
}));

vi.mock('../../../../../features/call/server/guest-event-network', () => ({
  meetEventClientIp: (headers: Headers) =>
    headers.get('cf-connecting-ip') ?? undefined,
}));

vi.mock('@tuturuuu/meet-core/features/call/lib/guest-access', () => ({
  resolveMeetGuestJoin: mocks.resolveMeetGuestJoin,
}));

vi.mock('@tuturuuu/meet-core/features/call/lib/guest-rate-limit', () => ({
  checkMeetGuestJoinLimit: mocks.checkMeetGuestJoinLimit,
  meetEventGuestJoinLimit: () => 100,
}));

vi.mock('@tuturuuu/meet-core/features/meeting-ai/server/usage-limit', () => ({
  meetAiUsageGuard: vi.fn(async () => ({ selection: { kind: 'local' } })),
}));

vi.mock('next/headers', () => ({
  cookies: mocks.cookies,
}));

vi.mock(
  '@tuturuuu/meet-core/features/call/server/guest-unverified-risk',
  () => ({
    assessMeetGuestUnverifiedJoin: async () => ({
      allowed: true,
      networkLimit: 3,
      decision: null,
    }),
  })
);

import { getMeetRealtimeTokenSecret } from '@tuturuuu/meet-core/features/call/lib/call-session';
import { verifyMeetGuestSession } from '@tuturuuu/meet-core/features/call/lib/guest-session';
import { POST } from './route';

const MEETING_ID = '11111111-1111-4111-8111-111111111111';
const WS_ID = '22222222-2222-4222-8222-222222222222';
const CREATOR_ID = '33333333-3333-4333-8333-333333333333';

describe('POST /api/meet-call/[meetingId]/guest with staff guest-verification override', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('MEET_REALTIME_TOKEN_SECRET', 's'.repeat(48));
    mocks.cookies.mockResolvedValue({ get: () => undefined });
    mocks.checkMeetGuestJoinLimit.mockResolvedValue({ ok: true });
    mocks.verifyTurnstileToken.mockRejectedValue(new Error('missing token'));
  });

  it('allows anonymous guest join without Turnstile while override is active, and re-enforces verification after expiry', async () => {
    // 1. Active override: guest joins with displayName only.
    mocks.resolveMeetGuestJoin.mockResolvedValueOnce({
      kind: 'available',
      meeting: {
        id: MEETING_ID,
        name: 'Override Room',
        ws_id: WS_ID,
        creator_id: CREATOR_ID,
      },
      guestVerificationOverride: {
        id: '44444444-4444-4444-8444-444444444444',
        product: 'meet',
        scope: 'room',
        scopeId: MEETING_ID,
        reason: 'Live event mitigation',
        createdBy: CREATOR_ID,
        createdAt: '2026-11-29T09:00:00.000Z',
        expiresAt: '2026-11-29T11:00:00.000Z',
      },
    });

    const duringRes = await POST(
      new Request(
        `https://meet.tuturuuu.com/api/meet-call/${MEETING_ID}/guest`,
        {
          method: 'POST',
          headers: {
            origin: 'https://meet.tuturuuu.com',
            'content-type': 'application/json',
            'cf-connecting-ip': '203.0.113.4',
          },
          body: JSON.stringify({ displayName: 'Event Guest' }),
        }
      ),
      { params: Promise.resolve({ meetingId: MEETING_ID }) }
    );
    expect(duringRes.status).toBe(200);
    expect(duringRes.headers.get('set-cookie')).toContain(
      `__Host-meet-guest-${MEETING_ID}=`
    );
    expect(mocks.verifyTurnstileToken).not.toHaveBeenCalled();

    // 2. After expiry (guestVerificationOverride undefined): verification enforced again!
    mocks.resolveMeetGuestJoin.mockResolvedValueOnce({
      kind: 'available',
      meeting: {
        id: MEETING_ID,
        name: 'Override Room',
        ws_id: WS_ID,
        creator_id: CREATOR_ID,
      },
    });

    const afterRes = await POST(
      new Request(
        `https://meet.tuturuuu.com/api/meet-call/${MEETING_ID}/guest`,
        {
          method: 'POST',
          headers: {
            origin: 'https://meet.tuturuuu.com',
            'content-type': 'application/json',
            'cf-connecting-ip': '203.0.113.4',
          },
          body: JSON.stringify({ displayName: 'Event Guest' }),
        }
      ),
      { params: Promise.resolve({ meetingId: MEETING_ID }) }
    );
    // Turnstile runs again; its failure only reaches the lobby unverified,
    // where a host must admit the guest.
    expect(afterRes.status).toBe(200);
    expect(mocks.verifyTurnstileToken).toHaveBeenCalledTimes(1);
    const cookie = afterRes.headers.get('set-cookie')?.split(';')[0] ?? '';
    const session = await verifyMeetGuestSession(
      cookie.slice(cookie.indexOf('=') + 1),
      MEETING_ID,
      getMeetRealtimeTokenSecret()
    );
    expect(session).toMatchObject({ displayName: 'Event Guest' });
    expect(session?.turnstileVerified).toBeUndefined();
  });

  it('still enforces rate limits even while verification override is active', async () => {
    mocks.resolveMeetGuestJoin.mockResolvedValueOnce({
      kind: 'available',
      meeting: {
        id: MEETING_ID,
        name: 'Override Room',
        ws_id: WS_ID,
        creator_id: CREATOR_ID,
      },
      guestVerificationOverride: {
        id: '44444444-4444-4444-8444-444444444444',
        product: 'meet',
        scope: 'product',
        scopeId: null,
        reason: 'Mitigation',
        createdBy: CREATOR_ID,
        createdAt: '2026-11-29T09:00:00.000Z',
        expiresAt: '2026-11-29T11:00:00.000Z',
      },
    });
    mocks.checkMeetGuestJoinLimit.mockResolvedValueOnce({
      ok: false,
      retryAfterSeconds: 60,
    });

    const limitedRes = await POST(
      new Request(
        `https://meet.tuturuuu.com/api/meet-call/${MEETING_ID}/guest`,
        {
          method: 'POST',
          headers: {
            origin: 'https://meet.tuturuuu.com',
            'content-type': 'application/json',
          },
          body: JSON.stringify({ displayName: 'Flood Guest' }),
        }
      ),
      { params: Promise.resolve({ meetingId: MEETING_ID }) }
    );
    expect(limitedRes.status).toBe(429);
    expect((await limitedRes.json()).code).toBe('MEET_GUEST_RATE_LIMITED');
  });
});
