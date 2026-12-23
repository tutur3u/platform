import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  guard: vi.fn(),
  refresh: vi.fn(),
  sharedSession: vi.fn(),
}));

vi.mock('@tuturuuu/auth/proxy', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tuturuuu/auth/proxy')>();
  return {
    ...actual,
    createMountedAppAuth: (
      options: Parameters<typeof actual.createMountedAppAuth>[0]
    ) => ({
      ...actual.createMountedAppAuth(options),
      resolveSession: mocks.sharedSession,
    }),
    refreshAppSessionForRequest: mocks.refresh,
  };
});
vi.mock('@tuturuuu/utils/api-proxy-guard', () => ({
  guardApiProxyRequest: mocks.guard,
  hasAuthenticatedBearerToken: (headers: Headers) =>
    headers.get('authorization')?.startsWith('Bearer ') ?? false,
}));
vi.mock('next-intl/navigation', () => ({ createNavigation: () => ({}) }));

import { proxy } from './proxy';

const HOST = 'https://mail.tuturuuu.com';
const SIBLING = 'https://forms.tuturuuu.com';
const MAIL = '/api/v1/workspaces/personal/mail';
const COOKIE = 'tuturuuu_app_session=fixture';

const send = (
  method: string,
  path: string,
  headers: Record<string, string> = {}
) => proxy(new NextRequest(`${HOST}${path}`, { headers, method }));

/** The request reached the API branch and may go on to its route. */
const continued = (response: Response) =>
  response.headers.get('x-middleware-next') === '1';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.guard.mockResolvedValue(null);
  for (const session of [mocks.refresh, mocks.sharedSession]) {
    session.mockImplementation(async () => ({
      ok: true,
      response: NextResponse.next(),
    }));
  }
});

describe.each([
  ['POST', `${MAIL}/mailboxes`],
  ['POST', `${MAIL}/mailboxes/box/members`],
  ['DELETE', `${MAIL}/mailboxes/box/members/user`],
  ['PATCH', `${MAIL}/mailboxes/box/settings`],
  ['PUT', '/api/v1/mail/domains'],
  ['PATCH', '/api/v1/mail/domains/domain/catch-all'],
])('%s %s with a session cookie', (method, path) => {
  it.each<[string, Record<string, string>]>([
    ['its own origin', { origin: HOST }],
    ['a same-origin fetch', { 'sec-fetch-site': 'same-origin' }],
    ['a server call without browser headers', {}],
  ])('continues for %s', async (_name, headers) => {
    const response = await send(method, path, { cookie: COOKIE, ...headers });
    expect(continued(response)).toBe(true);
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it.each<[string, Record<string, string>]>([
    ['another subdomain', { origin: SIBLING }],
    ['a same-site fetch', { origin: SIBLING, 'sec-fetch-site': 'same-site' }],
    ['a same-site fetch without an origin', { 'sec-fetch-site': 'same-site' }],
    ['another site', { origin: 'https://example.com' }],
    ['an opaque origin', { origin: 'null' }],
    [
      'another subdomain with a bearer',
      { authorization: 'Bearer fixture', origin: SIBLING },
    ],
  ])('refuses %s', async (_name, headers) => {
    const response = await send(method, path, { cookie: COOKIE, ...headers });
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: 'CSRF_REJECTED' });
    expect(mocks.refresh).not.toHaveBeenCalled();
    expect(mocks.guard).not.toHaveBeenCalled();
  });
});

describe('other callers of the Mail API', () => {
  it('refuses a path with repeated slashes like the plain one', async () => {
    const response = await send('POST', `/${MAIL}/mailboxes`, {
      cookie: COOKIE,
      origin: SIBLING,
    });
    expect(response.status).toBe(403);
  });

  it('keeps cross-origin reads', async () => {
    const response = await send('GET', `${MAIL}/bootstrap`, {
      cookie: COOKIE,
      origin: SIBLING,
    });
    expect(continued(response)).toBe(true);
    expect(response.headers.get('access-control-allow-origin')).toBe(SIBLING);
  });

  it('continues for the phone app and the CLI', async () => {
    const response = await send('POST', `${MAIL}/mailboxes/box/messages`, {
      authorization: 'Bearer fixture',
    });
    expect(continued(response)).toBe(true);
  });

  it.each(['cloudflare', 'ses'])(
    'continues for the %s webhook',
    async (provider) => {
      const response = await send('POST', `/api/v1/webhooks/mail/${provider}`);
      expect(continued(response)).toBe(true);
      expect(mocks.refresh).not.toHaveBeenCalled();
    }
  );

  it('leaves the central sign-out page to the logout route', async () => {
    const response = await send('POST', '/api/auth/logout', {
      cookie: COOKIE,
      origin: 'https://tuturuuu.com',
      'sec-fetch-site': 'same-site',
    });
    expect(continued(response)).toBe(true);
  });
});

describe('a Mail write under tuturuuu.com/mail', () => {
  const sendMounted = (headers: Record<string, string>) =>
    proxy(
      new NextRequest(`https://tuturuuu.com/mail${MAIL}/mailboxes`, {
        headers: { cookie: COOKIE, ...headers },
        method: 'POST',
        nextConfig: { basePath: '/mail' },
      })
    );

  it.each<[string, Record<string, string>]>([
    ['its own origin', { origin: 'https://tuturuuu.com' }],
    ['a same-origin fetch', { 'sec-fetch-site': 'same-origin' }],
  ])('continues for %s', async (_name, headers) => {
    const response = await sendMounted(headers);
    expect(continued(response)).toBe(true);
    expect(mocks.sharedSession).toHaveBeenCalledOnce();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it.each<[string, Record<string, string>]>([
    ["Mail's own host", { origin: HOST }],
    ['another subdomain', { origin: SIBLING }],
    ['a same-site fetch', { origin: SIBLING, 'sec-fetch-site': 'same-site' }],
    ['another site', { origin: 'https://example.com' }],
  ])('refuses %s', async (_name, headers) => {
    const response = await sendMounted(headers);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: 'CSRF_REJECTED' });
    expect(mocks.sharedSession).not.toHaveBeenCalled();
    expect(mocks.guard).not.toHaveBeenCalled();
  });
});
