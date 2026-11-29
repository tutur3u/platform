import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  connection: vi.fn(async () => {}),
  verifyCliAccessToken: vi.fn(),
  getAppSessionUserFromRequest: vi.fn(),
  resolveSupabaseSessionRequest: vi.fn(),
  getSatelliteAppSessionUser: vi.fn(),
  createAdminClient: vi.fn(),
  getUserById: vi.fn(),
  membershipMaybeSingle: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock('next/server', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next/server')>();
  return {
    ...actual,
    connection: mocks.connection,
  };
});

vi.mock('@tuturuuu/auth/cli-session', () => ({
  verifyCliAccessToken: mocks.verifyCliAccessToken,
}));

vi.mock('@tuturuuu/auth/app-session', () => ({
  getAppSessionUserFromRequest: mocks.getAppSessionUserFromRequest,
}));

vi.mock('@tuturuuu/auth/supabase-session-user', () => ({
  resolveSupabaseSessionRequest: mocks.resolveSupabaseSessionRequest,
}));

vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: mocks.getSatelliteAppSessionUser,
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
}));

import { GET, POST } from './route';

const STAFF_ID = '11111111-1111-4111-8111-111111111111';
const ROOM_ID = '22222222-2222-4222-8222-222222222222';
const OVERRIDE_ID = '33333333-3333-4333-8333-333333333333';

function verifiedStaffUser(overrides: Record<string, unknown> = {}) {
  return {
    id: STAFF_ID,
    email: 'alice@tuturuuu.com',
    email_confirmed_at: '2026-01-01T00:00:00.000Z',
    banned_until: null,
    app_metadata: { provider: 'email' },
    identities: [{ provider: 'email', identity_data: {} }],
    ...overrides,
  };
}

function setupAdmin() {
  mocks.createAdminClient.mockResolvedValue({
    auth: {
      admin: {
        getUserById: mocks.getUserById,
      },
    },
    from: vi.fn(() => ({
      select: vi.fn(() => ({
        eq: vi.fn(() => ({
          eq: vi.fn(() => ({
            eq: vi.fn(() => ({
              maybeSingle: mocks.membershipMaybeSingle,
            })),
          })),
        })),
      })),
    })),
    schema: vi.fn(() => ({
      rpc: mocks.rpc,
    })),
  });
}

describe('/api/v1/infrastructure/guest-verification', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupAdmin();
    mocks.verifyCliAccessToken.mockReturnValue({
      ok: true,
      claims: { sub: STAFF_ID },
    });
    mocks.getSatelliteAppSessionUser.mockResolvedValue({
      id: STAFF_ID,
      email: 'alice@tuturuuu.com',
    });
    mocks.getUserById.mockResolvedValue({
      data: { user: verifiedStaffUser() },
      error: null,
    });
    mocks.membershipMaybeSingle.mockResolvedValue({
      data: { user_id: STAFF_ID },
      error: null,
    });
  });

  it('denies unauthenticated callers with 401', async () => {
    mocks.getSatelliteAppSessionUser.mockResolvedValue(null);
    const res = await GET(
      new Request(
        'https://infra.tuturuuu.com/api/v1/infrastructure/guest-verification'
      )
    );
    expect(res.status).toBe(401);
  });

  it.each([
    ['non-staff external domain', { email: 'user@gmail.com' }],
    ['look-alike suffix domain', { email: 'staff@tuturuuu.com.evil.com' }],
    ['look-alike prefix domain', { email: 'staff@evil-tuturuuu.com' }],
    ['routed QA domain', { email: 'qa+abcd1234-1@tutur3u.com' }],
    [
      'QA staff test account on @tuturuuu.com',
      {
        email: 'qa+abcd1234-1@tuturuuu.com',
        app_metadata: { qa_test: true, qa_staff: true },
      },
    ],
    ['unconfirmed staff email', { email_confirmed_at: null }],
    ['banned staff account', { banned_until: '2099-01-01T00:00:00.000Z' }],
  ])('denies %s with 403', async (_label, overrides) => {
    mocks.getUserById.mockResolvedValue({
      data: { user: verifiedStaffUser(overrides) },
      error: null,
    });
    const res = await POST(
      new Request(
        'https://infra.tuturuuu.com/api/v1/infrastructure/guest-verification',
        {
          method: 'POST',
          headers: {
            authorization: 'Bearer ttr_app_valid',
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            action: 'disable',
            product: 'meet',
            scope: 'product',
            ttlSeconds: 7200,
            reason: 'Unauthorized attempt',
          }),
        }
      )
    );
    expect(res.status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('denies verified @tuturuuu.com staff without root workspace membership', async () => {
    mocks.membershipMaybeSingle.mockResolvedValue({ data: null, error: null });
    const res = await POST(
      new Request(
        'https://infra.tuturuuu.com/api/v1/infrastructure/guest-verification',
        {
          method: 'POST',
          headers: {
            authorization: 'Bearer ttr_app_valid',
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            action: 'disable',
            product: 'meet',
            scope: 'product',
            ttlSeconds: 7200,
            reason: 'Missing root membership',
          }),
        }
      )
    );
    expect(res.status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('denies cross-origin cookie POST requests', async () => {
    const res = await POST(
      new Request(
        'https://infra.tuturuuu.com/api/v1/infrastructure/guest-verification',
        {
          method: 'POST',
          headers: {
            origin: 'https://evil.example',
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            action: 'disable',
            product: 'meet',
            scope: 'product',
            ttlSeconds: 7200,
            reason: 'Cross origin attempt',
          }),
        }
      )
    );
    expect(res.status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('allows verified root staff to disable and re-enable guest verification and writes audit rows', async () => {
    const expiresAt = '2026-11-29T12:00:00.000Z';
    mocks.rpc.mockResolvedValueOnce({
      data: {
        verificationRequired: false,
        override: {
          id: OVERRIDE_ID,
          product: 'meet',
          scope: 'room',
          scopeId: ROOM_ID,
          reason: 'Live classroom incident',
          createdBy: STAFF_ID,
          createdByEmail: 'alice@tuturuuu.com',
          createdAt: '2026-11-29T10:00:00.000Z',
          expiresAt,
          revokedAt: null,
          revokedBy: null,
          revokeReason: null,
          active: true,
          status: 'active',
        },
        audit: {
          id: 1,
          occurredAt: '2026-11-29T10:00:00.000Z',
          action: 'disable',
          product: 'meet',
          scope: 'room',
          scopeId: ROOM_ID,
          overrideId: OVERRIDE_ID,
          actorUserId: STAFF_ID,
          actorEmail: 'alice@tuturuuu.com',
          reason: 'Live classroom incident',
          expiresAt,
          client: 'cli',
        },
      },
      error: null,
    });

    const disableRes = await POST(
      new Request(
        'https://infra.tuturuuu.com/api/v1/infrastructure/guest-verification',
        {
          method: 'POST',
          headers: {
            authorization: 'Bearer ttr_app_valid',
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            action: 'disable',
            product: 'meet',
            scope: 'room',
            scopeId: ROOM_ID,
            ttlSeconds: 7200,
            reason: 'Live classroom incident',
            client: 'cli',
          }),
        }
      )
    );
    expect(disableRes.status).toBe(201);
    const disableJson = await disableRes.json();
    expect(disableJson.verificationRequired).toBe(false);
    expect(disableJson.audit.action).toBe('disable');
    expect(disableJson.audit.actorEmail).toBe('alice@tuturuuu.com');
    expect(mocks.rpc).toHaveBeenCalledWith('guest_verification_disable', {
      p_product: 'meet',
      p_scope: 'room',
      p_scope_id: ROOM_ID,
      p_ttl_seconds: 7200,
      p_reason: 'Live classroom incident',
      p_actor_user_id: STAFF_ID,
      p_actor_email: 'alice@tuturuuu.com',
      p_client: 'cli',
    });

    mocks.rpc.mockResolvedValueOnce({
      data: {
        verificationRequired: true,
        revokedCount: 1,
        audit: {
          id: 2,
          occurredAt: '2026-11-29T10:30:00.000Z',
          action: 'enable',
          product: 'meet',
          scope: 'room',
          scopeId: ROOM_ID,
          overrideId: OVERRIDE_ID,
          actorUserId: STAFF_ID,
          actorEmail: 'alice@tuturuuu.com',
          reason: 'Incident resolved',
          expiresAt: null,
          client: 'admin-ui',
        },
      },
      error: null,
    });

    const enableRes = await POST(
      new Request(
        'https://infra.tuturuuu.com/api/v1/infrastructure/guest-verification',
        {
          method: 'POST',
          headers: {
            origin: 'https://infra.tuturuuu.com',
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            action: 'enable',
            product: 'meet',
            scope: 'room',
            scopeId: ROOM_ID,
            reason: 'Incident resolved',
          }),
        }
      )
    );
    expect(enableRes.status).toBe(200);
    const enableJson = await enableRes.json();
    expect(enableJson.verificationRequired).toBe(true);
    expect(enableJson.revokedCount).toBe(1);
    expect(enableJson.audit.action).toBe('enable');
    expect(enableJson.audit.client).toBe('admin-ui');
  });

  it('returns status and audit history to verified root staff', async () => {
    mocks.rpc.mockResolvedValueOnce({
      data: {
        evaluatedAt: '2026-11-29T10:00:00.000Z',
        overrides: [],
        audit: [],
      },
      error: null,
    });
    const res = await GET(
      new Request(
        'https://infra.tuturuuu.com/api/v1/infrastructure/guest-verification?product=meet&includeExpired=1',
        {
          headers: { authorization: 'Bearer ttr_app_valid' },
        }
      )
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.products).toEqual(['meet']);
    expect(body.overrides).toEqual([]);
  });

  it('strips cookies when forwarding non-CLI Bearer tokens (case-insensitive) and never falls back to cookie auth', async () => {
    mocks.resolveSupabaseSessionRequest.mockResolvedValueOnce({
      user: null,
      authError: null,
    });
    const res = await POST(
      new Request(
        'https://infra.tuturuuu.com/api/v1/infrastructure/guest-verification',
        {
          method: 'POST',
          headers: {
            authorization: 'bearer bogus-jwt',
            cookie: 'sb-test-auth-token=valid-cookie-session',
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            action: 'disable',
            product: 'meet',
            scope: 'product',
            ttlSeconds: 7200,
            reason: 'Bearer cookie-fallback guard check',
          }),
        }
      )
    );
    expect(res.status).toBe(401);
    expect(mocks.resolveSupabaseSessionRequest).toHaveBeenCalledTimes(1);
    const forwardedRequest = mocks.resolveSupabaseSessionRequest.mock
      .calls[0]?.[0] as Request;
    expect(forwardedRequest.headers.get('cookie')).toBeNull();
    expect(forwardedRequest.headers.get('authorization')).toBe(
      'Bearer bogus-jwt'
    );
    expect(mocks.getSatelliteAppSessionUser).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
