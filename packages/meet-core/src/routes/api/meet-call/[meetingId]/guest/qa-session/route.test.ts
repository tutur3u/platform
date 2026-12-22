import {
  MEET_QA_OPERATOR_VERIFY_PATH,
  meetQaCliDigest,
  verifyMeetQaServiceAuthorization,
} from '@tuturuuu/utils/meet-qa-operator-contract';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MEET_GUEST_COOKIE,
  MEET_QA_GUEST_MAX_TTL_SECONDS,
  signMeetGuestSession,
  verifyMeetGuestSession,
} from '@tuturuuu/meet-core/features/call/lib/guest-session';

vi.mock('server-only', () => ({}));

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  resolveSupabaseSessionRequest: vi.fn(),
  createAdminClient: vi.fn(),
  getUserById: vi.fn(),
  getPermissions: vi.fn(),
  resolveMeetGuestJoin: vi.fn(),
  checkMeetGuestJoinLimit: vi.fn(),
  meetHumanCheckGuard: vi.fn(),
  cookies: vi.fn(),
  rpc: vi.fn(),
  storeCounts: new Map<string, number>(),
}));

vi.mock('@tuturuuu/auth/supabase-session-user', () => ({
  resolveSupabaseSessionRequest: mocks.resolveSupabaseSessionRequest,
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.getPermissions,
}));

vi.mock('@tuturuuu/meet-core/features/call/lib/guest-access', () => ({
  resolveMeetGuestJoin: mocks.resolveMeetGuestJoin,
}));

vi.mock('@tuturuuu/meet-core/features/call/lib/guest-rate-limit', () => ({
  checkMeetGuestJoinLimit: mocks.checkMeetGuestJoinLimit,
  meetEventGuestJoinLimit: () => 100,
}));

vi.mock(
  '@tuturuuu/meet-core/features/call/server/guest-human-check',
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import('@tuturuuu/meet-core/features/call/server/guest-human-check')
      >();
    return {
      ...actual,
      meetHumanCheckGuard: mocks.meetHumanCheckGuard,
      meetHumanCheckStore: () => ({
        incr: async (key: string) => {
          const next = (mocks.storeCounts.get(key) ?? 0) + 1;
          mocks.storeCounts.set(key, next);
          return next;
        },
      }),
    };
  }
);

vi.mock('@tuturuuu/meet-core/features/meeting-ai/server/usage-limit', () => ({
  meetAiUsageGuard: vi.fn(async () => ({ selection: { kind: 'local' } })),
}));

vi.mock('next/headers', () => ({
  cookies: mocks.cookies,
}));

import { DELETE, POST } from './route';

const MEETING_ID = '11111111-1111-4111-8111-111111111111';
const WS_ID = '22222222-2222-4222-8222-222222222222';
const OPERATOR_ID = '33333333-3333-4333-8333-333333333333';
const HUMAN_SECRET = 'h'.repeat(48);
const REALTIME_SECRET = 'r'.repeat(48);

function staffOperator(overrides: Record<string, unknown> = {}) {
  return {
    id: OPERATOR_ID,
    email: 'qa-op@tuturuuu.com',
    email_confirmed_at: '2026-01-01T00:00:00.000Z',
    banned_until: null,
    app_metadata: { provider: 'email' },
    identities: [{ provider: 'email', identity_data: {} }],
    ...overrides,
  };
}

describe('/api/meet-call/[meetingId]/guest/qa-session', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.storeCounts.clear();
    vi.stubEnv('HUMAN_CHECK_SECRET', HUMAN_SECRET);
    vi.stubEnv('MEET_REALTIME_TOKEN_SECRET', REALTIME_SECRET);
    mocks.cookies.mockResolvedValue({ get: () => undefined });
    vi.stubGlobal('fetch', mocks.fetch);
    mocks.fetch.mockImplementation(async (url: URL, init: RequestInit) => {
      expect(url.pathname).toBe(MEET_QA_OPERATOR_VERIFY_PATH);
      expect(url.search).toBe('');
      expect(init.redirect).toBe('manual');
      expect(init.cache).toBe('no-store');
      const headers = new Headers(init.headers);
      expect(headers.has('cookie')).toBe(false);
      expect(
        verifyMeetQaServiceAuthorization(
          headers.get('authorization'),
          REALTIME_SECRET,
          Date.now()
        )
      ).toBe(meetQaCliDigest(String(init.body)));
      return Response.json({
        userId: OPERATOR_ID,
        email: 'qa-op@tuturuuu.com',
        isStaff: true,
        qaOperator: true,
        scopes: ['cli:access', 'internal-app:session'],
      });
    });
    mocks.getUserById.mockResolvedValue({
      data: { user: staffOperator() },
      error: null,
    });
    mocks.getPermissions.mockResolvedValue({
      membershipType: 'MEMBER',
      containsPermission: (perm: string) => perm === 'manage_qa_test_users',
    });
    mocks.createAdminClient.mockResolvedValue({
      auth: { admin: { getUserById: mocks.getUserById } },
      schema: () => ({ rpc: mocks.rpc }),
    });
    mocks.resolveMeetGuestJoin.mockResolvedValue({
      kind: 'available',
      meeting: {
        id: MEETING_ID,
        name: 'B3 Room',
        ws_id: WS_ID,
        creator_id: OPERATOR_ID,
      },
    });
    mocks.checkMeetGuestJoinLimit.mockResolvedValue({ ok: true });
    mocks.meetHumanCheckGuard.mockResolvedValue(null);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('fails closed on Web denial or failure and keeps the CLI token out of Meet logs', async () => {
    const token = 'ttr_app_header.payload.signature';
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map(
      (method) => vi.spyOn(console, method).mockImplementation(() => undefined)
    );
    const attempt = () =>
      POST(
        new Request(
          `https://meet.tuturuuu.com/api/meet-call/${MEETING_ID}/guest/qa-session`,
          {
            method: 'POST',
            headers: {
              authorization: `Bearer ${token}`,
              'content-type': 'application/json',
            },
            body: '{}',
          }
        ),
        { params: Promise.resolve({ meetingId: MEETING_ID }) }
      );
    mocks.fetch.mockResolvedValueOnce(new Response(null, { status: 401 }));
    expect((await attempt()).status).toBe(401);
    mocks.fetch.mockRejectedValueOnce(new Error(token));
    expect((await attempt()).status).toBe(503);
    mocks.fetch.mockResolvedValueOnce(new Response(null, { status: 429 }));
    expect((await attempt()).status).toBe(503);
    mocks.fetch.mockResolvedValueOnce(new Response(null, { status: 404 }));
    expect((await attempt()).status).toBe(503);
    mocks.fetch.mockResolvedValueOnce(Response.json({ userId: OPERATOR_ID }));
    expect((await attempt()).status).toBe(503);
    expect(mocks.getUserById).not.toHaveBeenCalled();
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });

  it.each([
    { label: '302', status: 302, opaque: false },
    { label: 'opaque redirect', status: 200, opaque: true },
  ])(
    'cancels the Web body and refuses a $label',
    async ({ status, opaque }) => {
      const cancel = vi.fn();
      const upstream = new Response(new ReadableStream({ cancel }), {
        status,
        headers: { location: 'https://redirect.invalid' },
      });
      if (opaque)
        vi.spyOn(upstream, 'type', 'get').mockReturnValue('opaqueredirect');
      mocks.fetch.mockResolvedValueOnce(upstream);

      const response = await POST(
        new Request(
          `https://meet.tuturuuu.com/api/meet-call/${MEETING_ID}/guest/qa-session`,
          {
            method: 'POST',
            headers: {
              authorization: 'Bearer ttr_app_header.payload.signature',
              'content-type': 'application/json',
            },
            body: '{}',
          }
        ),
        { params: Promise.resolve({ meetingId: MEETING_ID }) }
      );

      expect(response.status).toBe(503);
      expect(cancel).toHaveBeenCalledOnce();
      expect(mocks.fetch).toHaveBeenCalledOnce();
      expect(mocks.fetch.mock.calls[0]?.[1]?.redirect).toBe('manual');
      expect(mocks.getUserById).not.toHaveBeenCalled();
    }
  );

  it('refuses browser requests (API-only) and non-QA callers', async () => {
    // Browser request with Origin header refused before auth.
    const browserRes = await POST(
      new Request(
        `https://meet.tuturuuu.com/api/meet-call/${MEETING_ID}/guest/qa-session`,
        {
          method: 'POST',
          headers: {
            origin: 'https://meet.tuturuuu.com',
            authorization: 'Bearer ttr_app_header.payload.signature',
            'content-type': 'application/json',
          },
          body: JSON.stringify({}),
        }
      ),
      { params: Promise.resolve({ meetingId: MEETING_ID }) }
    );
    expect(browserRes.status).toBe(403);
    expect((await browserRes.json()).code).toBe('QA_BROWSER_REQUEST_FORBIDDEN');

    // Missing Authorization header -> 401.
    const anonRes = await POST(
      new Request(
        `https://meet.tuturuuu.com/api/meet-call/${MEETING_ID}/guest/qa-session`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{}',
        }
      ),
      { params: Promise.resolve({ meetingId: MEETING_ID }) }
    );
    expect(anonRes.status).toBe(401);

    // Staff without the QA permission receive the same CLI denial.
    mocks.getPermissions.mockResolvedValueOnce({
      membershipType: 'MEMBER',
      containsPermission: () => false,
    });
    const noPermRes = await POST(
      new Request(
        `https://meet.tuturuuu.com/api/meet-call/${MEETING_ID}/guest/qa-session`,
        {
          method: 'POST',
          headers: {
            authorization: 'Bearer ttr_app_header.payload.signature',
            'content-type': 'application/json',
          },
          body: '{}',
        }
      ),
      { params: Promise.resolve({ meetingId: MEETING_ID }) }
    );
    expect(noPermRes.status).toBe(401);

    // A QA test account cannot mint a QA guest session.
    mocks.getUserById.mockResolvedValueOnce({
      data: {
        user: staffOperator({
          email: 'qa+abcd1234-1@tuturuuu.com',
          app_metadata: { qa_test: true, qa_staff: true },
        }),
      },
      error: null,
    });
    const qaCallerRes = await POST(
      new Request(
        `https://meet.tuturuuu.com/api/meet-call/${MEETING_ID}/guest/qa-session`,
        {
          method: 'POST',
          headers: {
            authorization: 'Bearer ttr_app_header.payload.signature',
            'content-type': 'application/json',
          },
          body: '{}',
        }
      ),
      { params: Promise.resolve({ meetingId: MEETING_ID }) }
    );
    expect(qaCallerRes.status).toBe(401);
  });

  it('issues a verified, QA-tagged, ≤60m guest cookie via the real guest verification path', async () => {
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
    mocks.rpc.mockImplementationOnce(
      async (_fn: string, args: Record<string, unknown>) => ({
        data: {
          sessionId: args.p_session_id,
          runId: args.p_run_id,
          meetingId: args.p_meeting_id,
          guestId: args.p_guest_id,
          displayName: args.p_display_name,
          qaTag: `qa-meet-guest:${args.p_run_id}`,
          expiresAt,
          excludeAnalytics: true,
          excludeBilling: true,
        },
        error: null,
      })
    );

    const res = await POST(
      new Request(
        `https://meet.tuturuuu.com/api/meet-call/${MEETING_ID}/guest/qa-session`,
        {
          method: 'POST',
          headers: {
            authorization: 'Bearer ttr_app_header.payload.signature',
            'content-type': 'application/json',
            'cf-connecting-ip': '203.0.113.10',
          },
          body: JSON.stringify({
            displayName: 'QA B3 Guest',
            ttlSeconds: 1800,
            runId: 'abcd1234',
          }),
        }
      ),
      { params: Promise.resolve({ meetingId: MEETING_ID }) }
    );

    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.runId).toBe('abcd1234');
    expect(body.qaTag).toBe('qa-meet-guest:abcd1234');
    expect(body.turnstileVerified).toBe(true);
    expect(body.excludeAnalytics).toBe(true);
    expect(body.excludeBilling).toBe(true);
    expect(body.cookies).toHaveLength(1);
    expect(body.cookies[0].name).toBe(
      `${MEET_GUEST_COOKIE}-${MEETING_ID}`
    );
    expect(body.cookies[0].maxAge).toBeLessThanOrEqual(1800);

    // The single-use human-check pass token was actually redeemed through POST /guest!
    const redeemedPassKeys = [...mocks.storeCounts.keys()].filter((k) =>
      k.startsWith('hc:pass:')
    );
    expect(redeemedPassKeys).toHaveLength(1);

    // Cookie verifies with the real guest-session verifier and carries the QA tag.
    const verified = await verifyMeetGuestSession(
      body.cookies[0].value,
      MEETING_ID,
      REALTIME_SECRET
    );
    expect(verified).not.toBeNull();
    expect(verified?.turnstileVerified).toBe(true);
    expect(verified?.qa).toEqual({
      sessionId: body.sessionId,
      runId: 'abcd1234',
      tag: 'qa-meet-guest:abcd1234',
      excludeAnalytics: true,
      excludeBilling: true,
    });
    expect(verified!.exp - Math.floor(Date.now() / 1000)).toBeLessThanOrEqual(
      MEET_QA_GUEST_MAX_TTL_SECONDS
    );
  });

  it('rejects TTL above 60 minutes and fails closed when guest join is unavailable', async () => {
    const tooLong = await POST(
      new Request(
        `https://meet.tuturuuu.com/api/meet-call/${MEETING_ID}/guest/qa-session`,
        {
          method: 'POST',
          headers: {
            authorization: 'Bearer ttr_app_header.payload.signature',
            'content-type': 'application/json',
          },
          body: JSON.stringify({ ttlSeconds: 3601 }),
        }
      ),
      { params: Promise.resolve({ meetingId: MEETING_ID }) }
    );
    expect(tooLong.status).toBe(400);

    mocks.resolveMeetGuestJoin.mockResolvedValueOnce({ kind: 'unavailable' });
    const unavailable = await POST(
      new Request(
        `https://meet.tuturuuu.com/api/meet-call/${MEETING_ID}/guest/qa-session`,
        {
          method: 'POST',
          headers: {
            authorization: 'Bearer ttr_app_header.payload.signature',
            'content-type': 'application/json',
          },
          body: JSON.stringify({ ttlSeconds: 1800 }),
        }
      ),
      { params: Promise.resolve({ meetingId: MEETING_ID }) }
    );
    expect(unavailable.status).toBe(403);
    expect((await unavailable.json()).code).toBe('MEET_GUEST_UNAVAILABLE');
  });

  it('revokes QA guest sessions via DELETE and denies non-QA callers', async () => {
    const sessionId = '44444444-4444-4444-8444-444444444444';
    mocks.rpc.mockResolvedValueOnce({
      data: { revokedIds: [sessionId], revokedCount: 1 },
      error: null,
    });
    const res = await DELETE(
      new Request(
        `https://meet.tuturuuu.com/api/meet-call/${MEETING_ID}/guest/qa-session`,
        {
          method: 'DELETE',
          headers: {
            authorization: 'Bearer ttr_app_header.payload.signature',
            'content-type': 'application/json',
          },
          body: JSON.stringify({ sessionId }),
        }
      ),
      { params: Promise.resolve({ meetingId: MEETING_ID }) }
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      revokedIds: [sessionId],
      revokedCount: 1,
    });
    expect(mocks.rpc).toHaveBeenCalledWith('qa_meet_guest_revoke', {
      p_session_id: sessionId,
      p_run_id: null,
      p_operator_user_id: OPERATOR_ID,
      p_expired_only: false,
      p_meeting_id: MEETING_ID,
    });
  });

  it('strips cookies when forwarding case-insensitive non-CLI Bearer tokens to Supabase auth', async () => {
    mocks.resolveSupabaseSessionRequest.mockResolvedValueOnce({
      user: null,
      authError: null,
    });
    const res = await POST(
      new Request(
        `https://meet.tuturuuu.com/api/meet-call/${MEETING_ID}/guest/qa-session`,
        {
          method: 'POST',
          headers: {
            authorization: 'bearer invalid-jwt',
            cookie: 'sb-test-auth-token=operator-cookie',
            'content-type': 'application/json',
          },
          body: '{}',
        }
      ),
      { params: Promise.resolve({ meetingId: MEETING_ID }) }
    );
    expect(res.status).toBe(401);
    expect(mocks.resolveSupabaseSessionRequest).toHaveBeenCalledTimes(1);
    const forwardedRequest = mocks.resolveSupabaseSessionRequest.mock
      .calls[0]?.[0] as Request;
    expect(forwardedRequest.headers.get('cookie')).toBeNull();
    expect(forwardedRequest.headers.get('authorization')).toBe(
      'Bearer invalid-jwt'
    );
  });

  it('ignores an existing verified guest cookie on the outer request and mints a fresh QA guest cookie', async () => {
    const existingGuestCookie = await signMeetGuestSession(
      {
        guestId: '55555555-5555-4555-8555-555555555555',
        meetingId: MEETING_ID,
        displayName: 'Existing Guest',
        turnstileVerified: true,
        exp: Math.floor(Date.now() / 1000) + 600,
      },
      REALTIME_SECRET
    );
    mocks.cookies.mockResolvedValue({
      get: (name: string) =>
        name === MEET_GUEST_COOKIE ? { value: existingGuestCookie } : undefined,
    });
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
    mocks.rpc.mockImplementationOnce(
      async (_fn: string, args: Record<string, unknown>) => ({
        data: {
          sessionId: args.p_session_id,
          runId: args.p_run_id,
          meetingId: args.p_meeting_id,
          guestId: args.p_guest_id,
          displayName: args.p_display_name,
          qaTag: `qa-meet-guest:${args.p_run_id}`,
          expiresAt,
          excludeAnalytics: true,
          excludeBilling: true,
        },
        error: null,
      })
    );

    const res = await POST(
      new Request(
        `https://meet.tuturuuu.com/api/meet-call/${MEETING_ID}/guest/qa-session`,
        {
          method: 'POST',
          headers: {
            authorization: 'Bearer ttr_app_header.payload.signature',
            cookie: `${MEET_GUEST_COOKIE}=${existingGuestCookie}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            displayName: 'QA Fresh Guest',
            ttlSeconds: 1800,
            runId: 'ef567890',
          }),
        }
      ),
      { params: Promise.resolve({ meetingId: MEETING_ID }) }
    );
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.qaTag).toBe('qa-meet-guest:ef567890');
    expect(body.cookies[0].value).not.toBe(existingGuestCookie);
  });
});
