import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { proxy } from './proxy';

const APEX = 'https://tuturuuu.com';
const BASE = '/calendar';
const HOST = 'https://calendar.tuturuuu.com';
const RSVP = '/api/v1/calendar/invitations/rsvp';
const UNSUBSCRIBE = '/api/v1/calendar/invitations/unsubscribe';

const mocks = vi.hoisted(() => ({
  guardApiProxyRequest: vi.fn(),
  guardSawCredentials: [] as Array<{
    authorization: string | null;
    cookie: string | null;
  }>,
  refreshAppSessionForRequest: vi.fn(),
  resolveMountedSession: vi.fn(),
}));

vi.mock('@tuturuuu/auth/proxy', async (load) => {
  const actual = await load<typeof import('@tuturuuu/auth/proxy')>();
  return {
    ...actual,
    createCentralizedAuthProxy: () => vi.fn(),
    createMountedAppAuth: (
      options: Parameters<typeof actual.createMountedAppAuth>[0]
    ) =>
      actual.createMountedAppAuth(options, {
        resolveMountedSharedSession: mocks.resolveMountedSession,
        consumeMountedSharedSession: actual.consumeMountedSharedSession,
      }),
    refreshAppSessionForRequest: (
      ...args: Parameters<typeof mocks.refreshAppSessionForRequest>
    ) => mocks.refreshAppSessionForRequest(...args),
  };
});

vi.mock('@tuturuuu/utils/api-proxy-guard', () => ({
  guardApiProxyRequest: (request: NextRequest, options: unknown) => {
    mocks.guardSawCredentials.push({
      authorization: request.headers.get('authorization'),
      cookie: request.headers.get('cookie'),
    });
    return mocks.guardApiProxyRequest(request, options);
  },
  hasAuthenticatedBearerToken: () => false,
  isTrustedProxyBypassRequest: () => false,
}));

vi.mock('next-intl/middleware', () => ({
  default: () => () => NextResponse.next(),
}));

type RequestInitOf = NonNullable<ConstructorParameters<typeof NextRequest>[1]>;

function direct(path: string, init: RequestInitOf = {}) {
  return new NextRequest(HOST + path, init);
}

function mountedRequest(path: string, init: RequestInitOf = {}) {
  return new NextRequest(APEX + BASE + path, {
    ...init,
    nextConfig: { basePath: BASE },
  });
}

const surfaces = [
  ['direct host', direct],
  ['mounted base path', mountedRequest],
] as const;

function reachedHandler(response: NextResponse) {
  return response.headers.get('x-middleware-next') === '1';
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.guardSawCredentials.length = 0;
  mocks.guardApiProxyRequest.mockResolvedValue(null);
  mocks.refreshAppSessionForRequest.mockResolvedValue({
    ok: false,
    error: 'Unauthorized',
    response: NextResponse.next(),
  });
  mocks.resolveMountedSession.mockResolvedValue({
    ok: false,
    error: 'Unauthorized',
  });
});

describe('Calendar invitation link paths without a session', () => {
  for (const [surface, build] of surfaces)
    for (const path of [RSVP, UNSUBSCRIBE])
      for (const method of ['GET', 'POST']) {
        it(`reaches the handler for ${method} ${path} on the ${surface}`, async () => {
          const response = await proxy(build(`${path}?token=x`, { method }));
          expect(reachedHandler(response)).toBe(true);
          expect(response.status).toBe(200);
          expect(mocks.refreshAppSessionForRequest).not.toHaveBeenCalled();
          expect(mocks.resolveMountedSession).not.toHaveBeenCalled();
          expect(mocks.guardApiProxyRequest).toHaveBeenCalledTimes(1);
          expect(response.headers.getSetCookie()).toEqual([]);
        });
      }

  it('drops Cookie and Authorization before the guard and the handler', async () => {
    const response = await proxy(
      direct(`${RSVP}?token=x`, {
        headers: {
          authorization: 'Bearer user-token',
          cookie: 'sb-fixture-auth-token=signed-in',
          'user-agent': 'mail-client',
        },
      })
    );
    expect(reachedHandler(response)).toBe(true);
    expect(mocks.guardSawCredentials).toEqual([
      { authorization: null, cookie: null },
    ]);
    const forwarded = (
      response.headers.get('x-middleware-override-headers') ?? ''
    ).split(',');
    expect(forwarded).not.toContain('cookie');
    expect(forwarded).not.toContain('authorization');
    expect(forwarded).toContain('user-agent');
    expect(response.headers.getSetCookie()).toEqual([]);
  });

  it('returns the guard rejection without reaching the handler', async () => {
    const rejection = NextResponse.json({ error: 'limited' }, { status: 429 });
    mocks.guardApiProxyRequest.mockResolvedValue(rejection);
    const response = await proxy(direct(`${UNSUBSCRIBE}?token=x`));
    expect(response).toBe(rejection);
    expect(reachedHandler(response)).toBe(false);
  });
});

describe('Calendar invitation link exemption stays exact', () => {
  const gatedMethods = ['PUT', 'PATCH', 'DELETE'];
  const nearMisses = [
    `${RSVP}/extra`,
    `${RSVP}x`,
    `${RSVP}/`,
    `${UNSUBSCRIBE}/extra`,
    `${UNSUBSCRIBE}x`,
    `${UNSUBSCRIBE}/`,
    '/api/v1/calendar/invitations/RSVP',
    '/api/v1/calendar/invitations/Unsubscribe',
    '/api/V1/calendar/invitations/rsvp',
    '/api/v1/calendar/invitations/rs%76p',
    '/api/v1/calendar/invitations/%72svp',
    '/api/v1/calendar/invitations/unsubscrib%65',
    '/api/v1/calendar/invitations',
    '/api/v1/calendar/invitations/other',
    '/api/v1/calendar/invitations/rsvp/../other',
    '/api/v1/calendar/invitationsrsvp',
    '/api/v1/calendar/zzz',
    '/api/v1/workspaces/ws/calendar/events',
  ];

  for (const [surface, build] of surfaces) {
    for (const method of gatedMethods)
      for (const path of [RSVP, UNSUBSCRIBE])
        it(`gates ${method} ${path} on the ${surface}`, async () => {
          const response = await proxy(build(path, { method }));
          expect(reachedHandler(response)).toBe(false);
          expect(response.status).toBeGreaterThanOrEqual(400);
          expect(mocks.guardApiProxyRequest).not.toHaveBeenCalled();
        });

    for (const path of nearMisses)
      for (const method of ['GET', 'POST'])
        it(`gates ${method} ${path} on the ${surface}`, async () => {
          const response = await proxy(build(path, { method }));
          expect(reachedHandler(response)).toBe(false);
          expect(response.status).toBeGreaterThanOrEqual(400);
          expect(mocks.guardApiProxyRequest).not.toHaveBeenCalled();
        });
  }

  it('answers an anonymous gated request with 401 on the direct host', async () => {
    const response = await proxy(direct('/api/v1/calendar/zzz'));
    expect(response.status).toBe(401);
  });
});
