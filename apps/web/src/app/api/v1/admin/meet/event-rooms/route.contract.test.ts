import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  appToken: vi.fn(),
  browserSession: vi.fn(),
  permissions: vi.fn(),
  mfa: vi.fn(),
  appMfa: vi.fn(),
  verifyAppSession: vi.fn(),
  write: vi.fn(),
  rateLimit: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/auth/app-session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tuturuuu/auth/app-session')>()),
  getAppSessionTokenFromRequest: mocks.appToken,
  attachSupabaseAuthUser: vi.fn(),
}));
vi.mock('@/lib/api-auth-app-session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-auth-app-session')>()),
  verifyConfiguredAppSessionRequest: mocks.verifyAppSession,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createClient: vi.fn(),
  createAdminClient: vi.fn(),
}));
vi.mock('@/lib/server-timing', () => ({
  resolveTimedSessionUser: mocks.browserSession,
}));
vi.mock('@/lib/infrastructure/log-drain', () => ({
  setLogDrainUserContext: vi.fn(),
}));
vi.mock('@tuturuuu/utils/abuse-protection', () => ({
  extractIPFromHeaders: () => 'unknown',
  isIPBlocked: async () => null,
  recordApiAuthFailure: vi.fn(),
}));
vi.mock(
  '@tuturuuu/utils/abuse-protection/backend-rate-limit',
  async (load) => ({
    ...(await load<object>()),
    isBackendRateLimitError: () => false,
  })
);
vi.mock('@tuturuuu/utils/abuse-protection/user-suspension', () => ({
  checkUserSuspension: async () => ({ suspended: false }),
}));
vi.mock('@/lib/abuse-risk', () => ({
  resolveWebAbuseDecision: async () => ({ tier: 'trusted' }),
  enforceAdaptiveStepUpChallenge: async () => null,
  getAdaptiveRateLimitConfig: (config: unknown) => ({ config }),
  recordResponseAbuseSignal: vi.fn(),
}));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: mocks.rateLimit,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.permissions,
}));
vi.mock('@tuturuuu/utils/required-mfa-request', () => ({
  checkRequiredAccountMfa: mocks.mfa,
}));
vi.mock('@tuturuuu/utils/required-mfa-app-session', () => ({
  isRequiredMfaAppSessionAllowed: mocks.appMfa,
}));
vi.mock('@tuturuuu/utils/meet-event-rooms-server', () => ({
  writeMeetEventRoom: mocks.write,
}));

import { POST as archiveRoom } from './[slug]/archive/route';
import { PATCH } from './[slug]/route';
import { POST } from './route';

const actor = '8ea50000-0000-4000-8000-000000000001';
const host = '8ea50000-0000-4000-8000-000000000002';
const slug = 'contract-event';
const origin = 'https://tuturuuu.com';
const endpoint = `${origin}/api/v1/admin/meet/event-rooms`;
const wsId = '8ea50000-0000-4000-8000-000000000004';
const payload = { slug, wsId, title: 'Event', hostIds: [host] };
const routeContext = { params: Promise.resolve({ slug }) };

function request(
  method: 'POST' | 'PATCH',
  path = '',
  body?: unknown,
  headers?: Record<string, string>
) {
  return new NextRequest(`${endpoint}${path}`, {
    method,
    headers: {
      Origin: origin,
      'Content-Type': 'application/json',
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function expectError(response: Response, status: number, error: string) {
  expect(response.status).toBe(status);
  expect(await response.json()).toEqual({ error });
  expect(response.headers.get('cache-control')).toBe('private, no-store');
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('MEET_EVENT_ROOMS_ENABLED', 'true');
  vi.spyOn(console, 'error').mockImplementation(() => {});
  mocks.browserSession.mockResolvedValue({ user: { id: actor } });
  mocks.mfa.mockResolvedValue({ status: 'allowed' });
  mocks.appMfa.mockResolvedValue(true);
  mocks.permissions.mockResolvedValue({
    membershipType: 'MEMBER',
    containsPermission: (permission: string) => permission === 'admin',
  });
  mocks.write.mockResolvedValue({ dryRun: true });
  mocks.rateLimit.mockResolvedValue({ allowed: true, headers: {} });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('root workspace authorization', () => {
  it('checks the verified account in the root workspace and fails closed when permissions fail', async () => {
    mocks.permissions.mockRejectedValue(
      new Error('Permission lookup unavailable')
    );
    await expectError(
      await POST(request('POST', '', payload, { 'x-user-id': host })),
      503,
      'unavailable'
    );
    expect(mocks.permissions).toHaveBeenCalledWith({
      user: { id: actor },
      wsId: ROOT_WORKSPACE_ID,
    });
    expect(mocks.write).not.toHaveBeenCalled();
  });

  it('requires a trusted origin and reports the exact CSRF status', async () => {
    await expectError(
      await POST(
        request('POST', '', payload, { Origin: 'https://untrusted.test' })
      ),
      403,
      'csrf_rejected'
    );
    expect(mocks.write).not.toHaveBeenCalled();
  });

  it('reports missing browser MFA as 403 before the mutation RPC', async () => {
    mocks.mfa.mockResolvedValue({ status: 'required' });
    await expectError(
      await POST(request('POST', '', payload)),
      403,
      'mfa_required'
    );
    expect(mocks.write).not.toHaveBeenCalled();
  });

  it('passes a verified CLI bearer and the verified actor to the dry-run RPC', async () => {
    const token = 'ttr_app_test_fixture';
    mocks.appToken.mockReturnValue(token);
    mocks.verifyAppSession.mockResolvedValue({
      ok: true,
      token,
      claims: {
        iat: 1_796_000_000,
        sub: actor,
        origin_app: 'cli',
        target_app: 'platform',
        scopes: ['internal-app:session', 'cli:access'],
      },
    });
    const response = await POST(
      request('POST', '?dryRun=1', payload, {
        Authorization: `Bearer ${token}`,
      })
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ dryRun: true });
    expect(mocks.browserSession).not.toHaveBeenCalled();
    expect(mocks.write).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        p_action: 'create',
        p_actor_id: actor,
        p_dry_run: true,
      })
    );
  });

  it.each([
    ['workspace API key', { Authorization: 'Bearer workspace-key-fixture' }],
    ['Meet guest cookie', { Cookie: 'meet_guest_session=test-fixture' }],
  ] as const)(
    'returns 401 before permission lookup for a %s without an account session',
    async (_credential, headers) => {
      mocks.browserSession.mockResolvedValue({ user: null });
      const response = await POST(
        request('POST', '', payload, {
          ...headers,
          'x-user-id': actor,
          'x-role': 'admin',
        })
      );
      expect(response.status).toBe(401);
      expect(mocks.permissions).not.toHaveBeenCalled();
      expect(mocks.write).not.toHaveBeenCalled();
    }
  );

  it('denies an event host whose admin grant belongs to another workspace', async () => {
    mocks.browserSession.mockResolvedValue({ user: { id: host } });
    mocks.permissions.mockImplementation(
      async ({ wsId: requestedWorkspace }) => ({
        membershipType: 'MEMBER',
        containsPermission: (permission: string) =>
          requestedWorkspace === wsId && permission === 'admin',
      })
    );
    await expectError(
      await POST(
        request('POST', '', payload, { 'x-user-id': actor, 'x-role': 'admin' })
      ),
      403,
      'forbidden'
    );
    expect(mocks.permissions).toHaveBeenCalledWith({
      user: { id: host },
      wsId: ROOT_WORKSPACE_ID,
    });
    expect(mocks.write).not.toHaveBeenCalled();
  });

  it('returns unauthorized before Origin, permission, MFA, flag, or room state for a missing session', async () => {
    mocks.browserSession.mockResolvedValue({ user: null });
    mocks.mfa.mockResolvedValue({ status: 'required' });
    vi.stubEnv('MEET_EVENT_ROOMS_ENABLED', 'false');
    await expectError(
      await PATCH(
        request(
          'PATCH',
          `/${slug}`,
          { enabled: true },
          { Origin: 'https://untrusted.test' }
        ),
        routeContext
      ),
      401,
      'unauthorized'
    );
    expect(mocks.permissions).not.toHaveBeenCalled();
    expect(mocks.mfa).not.toHaveBeenCalled();
    expect(mocks.write).not.toHaveBeenCalled();
  });

  it('returns 413 before IP limits or authentication when the declared length exceeds 8192', async () => {
    mocks.browserSession.mockResolvedValue({ user: null });
    await expectError(
      await POST(request('POST', '', payload, { 'Content-Length': '8193' })),
      413,
      'payload_too_large'
    );
    expect(mocks.rateLimit).not.toHaveBeenCalled();
    expect(mocks.browserSession).not.toHaveBeenCalled();
    expect(mocks.write).not.toHaveBeenCalled();

    await expectError(
      await POST(request('POST', '', payload, { 'Content-Length': '8192' })),
      401,
      'unauthorized'
    );
    expect(mocks.browserSession).toHaveBeenCalledTimes(1);
  });

  it('preserves Retry-After from a shared IP rate limit before authenticating', async () => {
    mocks.rateLimit.mockResolvedValueOnce(
      Response.json(
        { error: 'Too Many Requests' },
        { status: 429, headers: { 'Retry-After': '17' } }
      )
    );
    const response = await POST(request('POST', '', payload));
    await expectError(response, 429, 'rate_limited');
    expect(response.headers.get('retry-after')).toBe('17');
    expect(mocks.browserSession).not.toHaveBeenCalled();
    expect(mocks.write).not.toHaveBeenCalled();
  });

  it('checks Origin and then root permission before MFA', async () => {
    mocks.permissions.mockResolvedValue({
      membershipType: 'MEMBER',
      containsPermission: () => false,
    });
    mocks.mfa.mockResolvedValue({ status: 'required' });
    await expectError(
      await POST(
        request('POST', '', payload, { Origin: 'https://untrusted.test' })
      ),
      403,
      'csrf_rejected'
    );
    expect(mocks.permissions).not.toHaveBeenCalled();

    await expectError(
      await POST(request('POST', '', payload)),
      403,
      'forbidden'
    );
    expect(mocks.permissions).toHaveBeenCalledTimes(1);
    expect(mocks.mfa).not.toHaveBeenCalled();
    expect(mocks.write).not.toHaveBeenCalled();
  });
});

describe('admin mutation responses', () => {
  it('returns 201 and both public URLs for a committed create', async () => {
    const meetingId = '8ea50000-0000-4000-8000-000000000003';
    mocks.write.mockResolvedValue({
      room: {
        slug,
        ws_id: wsId,
        meeting_id: meetingId,
        short_slug: 'contract-alias',
      },
    });
    const response = await POST(
      request('POST', '', {
        ...payload,
        shortSlug: 'contract-alias',
      })
    );
    expect(response.status).toBe(201);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await response.json()).toEqual({
      room: {
        slug,
        wsId,
        meetingId,
        shortSlug: 'contract-alias',
        shortUrl: 'https://ttr.gg/contract-alias',
        joinUrl: `${origin}/meet/e/${slug}`,
      },
    });
    expect(mocks.write).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        p_action: 'create',
        p_actor_id: actor,
        p_dry_run: false,
        p_fields: expect.objectContaining({ ws_id: wsId }),
      })
    );
  });

  it.each([
    ['slug', 'other-event'],
    ['shortSlug', 'other-alias'],
    ['wsId', ROOT_WORKSPACE_ID],
    ['shortLinkMode', 'adopt'],
    ['meetingId', host],
  ])(
    'rejects non-whitelisted PATCH field %s with 400',
    async (field, value) => {
      const response = await PATCH(
        request('PATCH', `/${slug}`, { title: 'New title', [field]: value }),
        routeContext
      );
      await expectError(response, 400, 'invalid_input');
      expect(mocks.write).not.toHaveBeenCalled();
    }
  );

  it.each(['', '?dryRun=1'])(
    'reports a permission revocation from the RPC as forbidden (%s)',
    async (query) => {
      mocks.write.mockResolvedValue({ error: 'forbidden' });
      await expectError(
        await POST(request('POST', query, payload)),
        403,
        'forbidden'
      );
      expect(mocks.write).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ p_actor_id: actor, p_dry_run: query !== '' })
      );
    }
  );

  it('returns unavailable when the audited mutation fails in the RPC', async () => {
    mocks.write.mockRejectedValue(new Error('Audit insert failed'));
    await expectError(
      await POST(request('POST', '', payload)),
      503,
      'unavailable'
    );
  });

  it('preserves conflict responses for an archived slug', async () => {
    mocks.write.mockResolvedValueOnce({ error: 'slug_taken' });
    await expectError(
      await POST(request('POST', '', payload)),
      409,
      'slug_taken'
    );

    mocks.write.mockResolvedValueOnce({ error: 'room_archived' });
    await expectError(
      await PATCH(
        request('PATCH', `/${slug}`, { enabled: true }),
        routeContext
      ),
      409,
      'room_archived'
    );
  });

  it('permits the room stop and blocks re-enabling it while the global flag is off', async () => {
    vi.stubEnv('MEET_EVENT_ROOMS_ENABLED', 'false');
    await expectError(
      await PATCH(
        request('PATCH', `/${slug}`, { enabled: true }),
        routeContext
      ),
      503,
      'feature_disabled'
    );
    expect(mocks.write).not.toHaveBeenCalled();
    mocks.write.mockResolvedValue({ error: 'not_found' });
    await expectError(
      await PATCH(
        request('PATCH', `/${slug}`, { enabled: false }),
        routeContext
      ),
      404,
      'not_found'
    );
    expect(mocks.write).toHaveBeenCalledWith(
      expect.objectContaining({
        p_action: 'update',
        p_fields: expect.objectContaining({ enabled: false }),
      })
    );
  });

  it('passes archive preview to the RPC without requesting a committed archive', async () => {
    const response = await archiveRoom(
      request('POST', `/${slug}/archive?dryRun=1`),
      routeContext
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ dryRun: true });
    expect(mocks.write).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        p_action: 'archive',
        p_slug: slug,
        p_dry_run: true,
      })
    );
  });
});
