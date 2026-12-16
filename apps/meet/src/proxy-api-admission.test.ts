import { resolveMeetGuestRateLimitActor } from '@tuturuuu/meet-core/features/call/lib/guest-rate-limit-actor';
import { NextRequest, NextResponse } from 'next/server';
import { createHmac } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createBuildInfoHandler } from '../../../packages/utils/src/build-info-route';
import { isLegacyMeetAiApi } from './lib/legacy-meet-ai-api';
import { proxy } from './proxy';

const mocks = vi.hoisted(() => {
  const authProxy = vi.fn();
  let centralizedAuthOptions: unknown;

  return {
    authProxy,
    getCentralizedAuthOptions: () => centralizedAuthOptions,
    clearSupabaseAuthCookies: vi.fn(
      (_request: NextRequest, response: NextResponse) => response
    ),
    consumeVerifyTokenRequest: vi.fn(),
    createCentralizedAuthProxy: vi.fn((options: unknown) => {
      centralizedAuthOptions = options;
      return authProxy;
    }),
    getAppSessionClaimsFromRequest: vi.fn(),
    getCurrentUserDefaultWorkspace: vi.fn(),
    getRequestHeadersWithResponseCookies: vi.fn(
      (request: NextRequest) => request.headers
    ),
    guardApiProxyRequest: vi.fn(),
    hasSupportedSupabaseAuthCookie: vi.fn(),
    hasWebAppSessionTokenFromRequest: vi.fn(),
    normalizeAuthRedirectPath: vi.fn(
      (_value: string | null | undefined, _origin: string, fallback: string) =>
        fallback
    ),
    propagateAuthCookies: vi.fn(),
    refreshAppSessionForRequest: vi.fn(),
    withForwardedInternalApiAuth: vi.fn((headers: Headers) => ({ headers })),
  };
});

vi.mock('@tuturuuu/auth/app-session', () => ({
  clearSupabaseAuthCookies: (
    ...args: Parameters<typeof mocks.clearSupabaseAuthCookies>
  ) => mocks.clearSupabaseAuthCookies(...args),
  getAppSessionClaimsFromRequest: (
    ...args: Parameters<typeof mocks.getAppSessionClaimsFromRequest>
  ) => mocks.getAppSessionClaimsFromRequest(...args),
  hasSupportedSupabaseAuthCookie: (
    ...args: Parameters<typeof mocks.hasSupportedSupabaseAuthCookie>
  ) => mocks.hasSupportedSupabaseAuthCookie(...args),
  hasWebAppSessionTokenFromRequest: (
    ...args: Parameters<typeof mocks.hasWebAppSessionTokenFromRequest>
  ) => mocks.hasWebAppSessionTokenFromRequest(...args),
}));

vi.mock('@tuturuuu/auth/proxy', async () => ({
  ...(await vi.importActual<typeof import('@tuturuuu/auth/proxy')>(
    '@tuturuuu/auth/proxy'
  )),
  consumeVerifyTokenRequest: (
    ...args: Parameters<typeof mocks.consumeVerifyTokenRequest>
  ) => mocks.consumeVerifyTokenRequest(...args),
  createCentralizedAuthProxy: (
    ...args: Parameters<typeof mocks.createCentralizedAuthProxy>
  ) => mocks.createCentralizedAuthProxy(...args),
  getRequestHeadersWithResponseCookies: (
    ...args: Parameters<typeof mocks.getRequestHeadersWithResponseCookies>
  ) => mocks.getRequestHeadersWithResponseCookies(...args),
  normalizeAuthRedirectPath: (
    ...args: Parameters<typeof mocks.normalizeAuthRedirectPath>
  ) => mocks.normalizeAuthRedirectPath(...args),
  propagateAuthCookies: (
    ...args: Parameters<typeof mocks.propagateAuthCookies>
  ) => mocks.propagateAuthCookies(...args),
  refreshAppSessionForRequest: (
    ...args: Parameters<typeof mocks.refreshAppSessionForRequest>
  ) => mocks.refreshAppSessionForRequest(...args),
}));

vi.mock('@tuturuuu/internal-api', () => ({
  getCurrentUserDefaultWorkspace: (
    ...args: Parameters<typeof mocks.getCurrentUserDefaultWorkspace>
  ) => mocks.getCurrentUserDefaultWorkspace(...args),
  withForwardedInternalApiAuth: (
    ...args: Parameters<typeof mocks.withForwardedInternalApiAuth>
  ) => mocks.withForwardedInternalApiAuth(...args),
}));

vi.mock('@tuturuuu/utils/api-proxy-guard', () => ({
  guardApiProxyRequest: (
    ...args: Parameters<typeof mocks.guardApiProxyRequest>
  ) => mocks.guardApiProxyRequest(...args),
}));

vi.mock('next-intl/middleware', () => ({
  default: () => () => NextResponse.next(),
}));

vi.mock('next-intl/routing', () => ({
  defineRouting: (config: unknown) => config,
}));

vi.mock('next-intl/navigation', () => ({
  createNavigation: () => ({
    Link: 'a',
    redirect: () => undefined,
    usePathname: () => '/',
    useRouter: () => ({}),
  }),
}));

vi.mock('@tuturuuu/meet-core/i18n/routing', () => ({
  supportedLocales: ['en', 'vi'],
  defaultLocale: 'en',
}));

// Exercise the actual public handler after the real proxy boundary admits it.
describe('Meet QA CLI proxy admission', () => {
  beforeEach(() => {
    mocks.refreshAppSessionForRequest.mockReset();
    mocks.refreshAppSessionForRequest.mockResolvedValue(null);
    mocks.guardApiProxyRequest.mockReset();
    mocks.guardApiProxyRequest.mockResolvedValue(null);
  });

  it.each(['POST', 'DELETE'])(
    'defers CLI verification for %s and retains the request budget',
    async (method) => {
      const request = new NextRequest(
        'https://meet.tuturuuu.com/api/meet-call/11111111-1111-4111-8111-111111111111/guest/qa-session',
        {
          method,
          headers: {
            authorization: 'Bearer ttr_app_fixture',
            cookie: 'ttr_app_session=fixture',
          },
          body: '{}',
        }
      );
      expect((await proxy(request)).headers.get('x-middleware-next')).toBe('1');
      expect(mocks.refreshAppSessionForRequest).not.toHaveBeenCalled();
      expect(mocks.guardApiProxyRequest).toHaveBeenCalledOnce();
      expect(mocks.guardApiProxyRequest.mock.calls[0]?.[1]).toMatchObject({
        additionalRoutePolicies: [{ key: 'meet-qa-cli' }],
      });
      const guarded = mocks.guardApiProxyRequest.mock
        .calls[0]?.[0] as NextRequest;
      expect(guarded.headers.has('authorization')).toBe(false);
      expect(guarded.headers.has('cookie')).toBe(false);
      expect(request.headers.has('authorization')).toBe(true);
      expect(await guarded.text()).toBe('{}');
      expect(await request.text()).toBe('{}');
    }
  );

  it.each([
    ['GET', 'qa-session', 'ttr_app_fixture'],
    ['POST', 'qa-session-extra', 'ttr_app_fixture'],
    ['POST', 'qa-session', 'provider-fixture'],
  ])('keeps ordinary auth for %s %s', async (method, suffix, bearer) => {
    const request = new NextRequest(
      `https://meet.tuturuuu.com/api/meet-call/11111111-1111-4111-8111-111111111111/guest/${suffix}`,
      { method, headers: { authorization: `Bearer ${bearer}` } }
    );
    await proxy(request);
    expect(mocks.refreshAppSessionForRequest).toHaveBeenCalledOnce();
    expect(mocks.guardApiProxyRequest.mock.calls[0]?.[0]).toBe(request);
  });
});

describe('Meet public build identity boundary', () => {
  beforeEach(() => {
    mocks.refreshAppSessionForRequest.mockReset();
    mocks.refreshAppSessionForRequest.mockResolvedValue({
      ok: false,
      error: 'Invalid app session',
    });
    mocks.guardApiProxyRequest.mockReset();
    mocks.guardApiProxyRequest.mockResolvedValue(null);
  });
  it.each([undefined, 'ttr_app_session=synthetic-stale'])(
    'admits only public GET without refreshing absent/stale session %s',
    async (cookie) => {
      const response = await proxy(
        new NextRequest('https://meet.tuturuuu.com/api/build-info', {
          headers: cookie ? { cookie } : undefined,
        })
      );
      expect(response.headers.get('x-middleware-next')).toBe('1');
      expect(mocks.refreshAppSessionForRequest).not.toHaveBeenCalled();
      expect(mocks.guardApiProxyRequest).toHaveBeenCalledOnce();
      expect(mocks.guardApiProxyRequest.mock.calls[0]?.[1]).toMatchObject({
        sessionActorTargetApps: ['meet', 'web'],
        // Verified guests get their own budget through the signed cookie.
        resolveGuestActor: resolveMeetGuestRateLimitActor,
      });
      const identity = createBuildInfoHandler('meet')();
      expect(identity.status).toBe(200);
      expect(identity.headers.get('cache-control')).toBe('no-store, max-age=0');
      expect((await identity.json()).appName).toBe('meet');
    }
  );
  it.each([
    ['POST', '/api/build-info'],
    ['HEAD', '/api/build-info'],
    ['GET', '/api/build-info/'],
    ['GET', '/api/build-info-extra'],
    ['GET', '/api/build-info/private'],
    ['GET', '/api/meet-ai/private'],
  ])('retains session admission for %s %s', async (method, path) => {
    const response = await proxy(
      new NextRequest(`https://meet.tuturuuu.com${path}`, { method })
    );
    expect(response.status).toBe(401);
    expect(mocks.refreshAppSessionForRequest).toHaveBeenCalledOnce();
    expect(mocks.guardApiProxyRequest).not.toHaveBeenCalled();
  });
  it.each([
    ['MFA_REQUIRED', 403],
    ['rate-limited', 429],
  ])(
    'preserves API guard denial %s on the public identity route',
    async (code, status) => {
      mocks.guardApiProxyRequest.mockResolvedValue(
        NextResponse.json({ code }, { status })
      );
      const response = await proxy(
        new NextRequest('https://meet.tuturuuu.com/api/build-info')
      );
      expect(response.status).toBe(status);
      expect(await response.json()).toEqual({ code });
      expect(mocks.refreshAppSessionForRequest).not.toHaveBeenCalled();
    }
  );
  it('retains private API MFA failure instead of reaching the route', async () => {
    mocks.refreshAppSessionForRequest.mockResolvedValue({
      ok: false,
      error: 'MFA required',
    });
    const response = await proxy(
      new NextRequest('https://meet.tuturuuu.com/api/meet-ai/private')
    );
    expect(response.status).toBe(403);
    expect((await response.json()).code).toBe('MFA_REQUIRED');
    expect(mocks.guardApiProxyRequest).not.toHaveBeenCalled();
  });
});

describe('Meet AI default-off: legacy web Meet AI routes', () => {
  beforeEach(() => {
    mocks.refreshAppSessionForRequest.mockReset();
    mocks.refreshAppSessionForRequest.mockResolvedValue({ ok: true });
    mocks.guardApiProxyRequest.mockReset();
    mocks.guardApiProxyRequest.mockResolvedValue(null);
  });
  it.each([
    ['POST', '/api/ai/meetings/transcription'],
    ['POST', '/api/ai/meetings/summary'],
    ['GET', '/api/ai/meetings'],
    ['POST', '/api/ai/meetings/'],
    ['POST', '/api/AI/Meetings/transcription'],
    ['POST', '/api/ai//meetings/transcription'],
    ['POST', '/api//ai/meetings/summary'],
    ['POST', '/api/ai/meetings%2Ftranscription'],
    ['POST', '/api/ai/%6Deetings/summary'],
  ])(
    'answers %s %s with 403 before session refresh or forwarding',
    async (method, path) => {
      expect(isLegacyMeetAiApi(path)).toBe(true);
      const response = await proxy(
        new NextRequest(`https://meet.tuturuuu.com${path}`, { method })
      );
      expect(response.status).toBe(403);
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      expect(response.headers.get('x-middleware-next')).toBeNull();
      expect((await response.json()).code).toBe(
        'MEET_AI_WORKSPACE_NOT_ENABLED'
      );
      expect(mocks.refreshAppSessionForRequest).not.toHaveBeenCalled();
      expect(mocks.guardApiProxyRequest).not.toHaveBeenCalled();
    }
  );
  it.each([
    '/api/ai/meetingsx',
    '/api/ai/chat',
    '/api/meet-call/5e5217de-9bb3-4e20-8d99-526ad3e7e34f/token',
    '/api/meet-call/5e5217de-9bb3-4e20-8d99-526ad3e7e34f/public-info',
  ])(
    'keeps non-legacy API path %s on the normal admission path',
    async (path) => {
      expect(isLegacyMeetAiApi(path)).toBe(false);
      const response = await proxy(
        new NextRequest(`https://meet.tuturuuu.com${path}`, { method: 'POST' })
      );
      expect(response.status).not.toBe(403);
      expect(mocks.refreshAppSessionForRequest).toHaveBeenCalledOnce();
      expect(mocks.guardApiProxyRequest).toHaveBeenCalledOnce();
    }
  );
  it('gives meeting settings their own rate limit', async () => {
    await proxy(
      new NextRequest(
        'https://meet.tuturuuu.com/api/meet-call/5e5217de-9bb3-4e20-8d99-526ad3e7e34f/settings',
        { method: 'PATCH' }
      )
    );
    const [request, options] = mocks.guardApiProxyRequest.mock.calls[0] as [
      NextRequest,
      {
        additionalRoutePolicies: {
          key: string;
          matches: (request: NextRequest) => boolean;
        }[];
      },
    ];
    expect(
      options.additionalRoutePolicies.find((policy) => policy.matches(request))
        ?.key
    ).toBe('meet-meeting-settings');
  });
});

describe('per-speaker outbox delivery admission', () => {
  const secret = 'disposable-outbox-test-secret';
  const sign = (payload: Record<string, unknown>) => {
    const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
    return `${encoded}.${createHmac('sha256', secret).update(encoded).digest('base64url')}`;
  };
  const now = () => Math.floor(Date.now() / 1000);
  const valid = () =>
    sign({
      aud: 'meet-service',
      purpose: 'self-outbox',
      roomId: 'ws:meeting',
      exp: now() + 60,
    });
  const deliver = (
    token: string | null,
    path = '/api/meet-ai/self/outbox',
    method = 'POST'
  ) =>
    proxy(
      new NextRequest(`https://meet.tuturuuu.com${path}`, {
        method,
        headers: token ? { authorization: `Bearer ${token}` } : undefined,
      })
    );

  beforeEach(() => {
    process.env.MEET_REALTIME_TOKEN_SECRET = secret;
    mocks.refreshAppSessionForRequest.mockReset();
    mocks.refreshAppSessionForRequest.mockResolvedValue({
      ok: false,
      error: 'Invalid app session',
    });
    mocks.guardApiProxyRequest.mockReset();
    mocks.guardApiProxyRequest.mockResolvedValue(null);
  });

  it('skips the session refresh only for a valid outbox credential', async () => {
    const response = await deliver(valid());
    expect(response.headers.get('x-middleware-next')).toBe('1');
    expect(mocks.refreshAppSessionForRequest).not.toHaveBeenCalled();
    expect(mocks.guardApiProxyRequest).toHaveBeenCalledOnce();
  });

  it('skips the session refresh for a chat-upload cleanup credential', async () => {
    const token = sign({
      aud: 'meet-service',
      purpose: 'chat-upload-delete',
      roomId: 'ws:meeting',
      exp: now() + 60,
    });
    const response = await deliver(token, '/api/meet-call/chat-upload-deletes');
    expect(response.headers.get('x-middleware-next')).toBe('1');
    expect(mocks.refreshAppSessionForRequest).not.toHaveBeenCalled();
  });

  it.each([
    ['a missing credential', () => null, undefined, undefined],
    [
      'a wrong purpose',
      () =>
        sign({
          aud: 'meet-service',
          purpose: 'attendance-ledger',
          roomId: 'ws:meeting',
          exp: now() + 60,
        }),
      undefined,
      undefined,
    ],
    [
      'an expired credential',
      () =>
        sign({
          aud: 'meet-service',
          purpose: 'self-outbox',
          roomId: 'ws:meeting',
          exp: now() - 1,
        }),
      undefined,
      undefined,
    ],
    [
      'a credential living too long',
      () =>
        sign({
          aud: 'meet-service',
          purpose: 'self-outbox',
          roomId: 'ws:meeting',
          exp: now() + 3600,
        }),
      undefined,
      undefined,
    ],
    ['another path', valid, '/api/meet-ai/self/outbox/x', undefined],
    ['another method', valid, undefined, 'PUT'],
  ])('keeps session admission for %s', async (_label, token, path, method) => {
    const response = await deliver(token(), path, method);
    expect(response.status).toBe(401);
    expect(mocks.refreshAppSessionForRequest).toHaveBeenCalledOnce();
    expect(mocks.guardApiProxyRequest).not.toHaveBeenCalled();
  });
});
