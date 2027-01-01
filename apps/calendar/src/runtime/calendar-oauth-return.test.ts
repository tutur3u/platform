// @vitest-environment node
import { createHash } from 'node:crypto';
import { inspect } from 'node:util';
import { NextResponse } from 'next/dist/server/web/spec-extension/response';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CalendarTelemetryPort } from './request-telemetry.server';

const suppliers = vi.hoisted(() => ({
  start: vi.fn<(request: Request) => Promise<Response>>(),
  updateSession: vi.fn(),
  assurance: vi.fn(),
  appClaims: vi.fn(),
  route: vi.fn<(request: Request) => Promise<Response>>(),
}));
vi.mock('@tuturuuu/start-bridge/start/server-entry', () => ({
  createBridgeStartHandler: () => ({ fetch: suppliers.start }),
}));
vi.mock('@tanstack/react-start/server-only', () => ({}));
vi.mock('@tuturuuu/supabase/next/proxy', () => ({
  updateSession: suppliers.updateSession,
}));
vi.mock('@tuturuuu/utils/required-mfa-runtime', () => ({
  enforceRequiredMfaRequest: suppliers.assurance,
}));
vi.mock('../../../../packages/auth/src/proxy/supabase-app-claims', () => ({
  createAppSessionClaimsFromSupabaseClaims: suppliers.appClaims,
}));
vi.mock(
  '../../../../packages/auth/src/proxy/verified-request-user',
  async (original) => ({
    ...(await original<object>()),
    peekVerifiedTotpFactor: () => false,
  })
);
vi.mock('@tuturuuu/utils/api-proxy-guard', async (original) => ({
  ...(await original<object>()),
  guardApiProxyRequest: async () => null,
}));
vi.mock('../app/api/v1/calendar/auth/callback/route', () => ({
  GET: suppliers.route,
}));
vi.mock('../app/api/v1/calendar/auth/microsoft/callback/route', () => ({
  GET: suppliers.route,
}));
vi.mock('../app/api/v1/calendar/auth/route', () => ({ GET: suppliers.route }));

import calendarWorker from '../../cloudflare/worker';
import { createCalendarOAuthState } from '../lib/calendar/calendar-oauth-state';
import { handleCalendarRequest } from './handler';

const SECRET = 'mock-provider-secret';
const WS = '00000000-0000-4000-8000-0000000000aa';
const MOUNT = 'https://tuturuuu.com/calendar';
const CALLBACK = '/api/v1/calendar/auth/callback';
const PARKED = '__Secure-calendar-oauth-return-';
const handleOf = (signed: string) =>
  createHash('sha256').update(signed).digest('hex').slice(0, 32);
const parkedPair = (signed: string, code = 'provider-code') =>
  `${PARKED}${handleOf(signed)}=${encodeURIComponent(
    new URLSearchParams({ code, state: signed }).toString()
  )}`;
const env = {
  ASSETS: { fetch: async () => new Response('asset') },
  TTR_ONE_ORIGIN_CALENDAR: 'on',
};
const ctx = { waitUntil: (work: Promise<unknown>) => void work };
const telemetry: CalendarTelemetryPort = {
  setActor: () => {},
  cron: async (_options, handler) => handler(),
};

/** The browser's session cookie as Web writes it, with its refresh token. */
function sessionCookie() {
  const session = JSON.stringify({
    access_token: 'header.payload.signature',
    refresh_token: 'web-owned-refresh',
    expires_at: 1,
  });
  return `sb-fixture-auth-token=base64-${Buffer.from(session).toString('base64url')}`;
}
const state = (now?: number, provider: 'google' | 'microsoft' = 'google') =>
  createCalendarOAuthState(
    provider,
    { userId: 'person-1', wsId: WS },
    SECRET,
    now
  ).state;

function visit(url: string, headers: Record<string, string> = {}) {
  return handleCalendarRequest(
    new Request(url, {
      headers: {
        accept: 'text/html',
        cookie: sessionCookie(),
        'sec-fetch-dest': 'document',
        'sec-fetch-mode': 'navigate',
        'sec-fetch-site': 'cross-site',
        ...headers,
      },
    }),
    env,
    ctx,
    telemetry
  );
}
function signedIn(active: boolean) {
  suppliers.updateSession.mockImplementation(async () => ({
    res: NextResponse.next(),
    claims: active
      ? { sub: 'person-1', exp: Date.now() / 1000 + 3600, aal: 'aal1' }
      : null,
  }));
}
const target = (response: Response) =>
  new URL(response.headers.get('location') ?? 'about:blank');
const parkedOf = (response: Response) =>
  response.headers.getSetCookie().find((cookie) => cookie.startsWith(PARKED)) ??
  '';

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.stubEnv('GOOGLE_CLIENT_ID', 'mock-client');
  vi.stubEnv('GOOGLE_CLIENT_SECRET', SECRET);
  vi.stubEnv('MICROSOFT_CLIENT_SECRET', SECRET);
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://fixture.supabase.co');
  suppliers.assurance.mockResolvedValue(null);
  suppliers.appClaims.mockResolvedValue({
    sub: 'person-1',
    target_app: 'calendar',
    exp: Date.now() / 1000 + 3600,
  });
  suppliers.route.mockResolvedValue(
    new Response(null, {
      status: 302,
      headers: { location: `${MOUNT}/${WS}?provider=google&connected=true` },
    })
  );
});
afterEach(() => vi.unstubAllEnvs());

it.each([
  [CALLBACK, '?'],
  ['/api/v1/calendar/auth/microsoft/callback', '?'],
  [CALLBACK, '%3F'],
  ['/api/v1/calendar/auth/microsoft/callback', '%3f'],
])(
  'logs the callback path without its query (%s with %s)',
  async (path, delimiter) => {
    const levels = ['info', 'log', 'warn', 'error', 'debug', 'trace'] as const;
    const captured = levels.map((level) =>
      vi.spyOn(console, level).mockImplementation(() => {})
    );
    const query = 'code=fixture-code&state=fixture-state&ticket=fixture-ticket';
    const suffix =
      delimiter + (delimiter === '?' ? query : encodeURIComponent(query));
    try {
      const response = await calendarWorker.fetch(
        new Request(`${MOUNT}${path}${suffix}`),
        env,
        ctx
      );
      expect(console.info).toHaveBeenCalledExactlyOnceWith({
        event: 'http.request',
        method: 'GET',
        path: `/calendar${path}`,
        status: response.status,
        durationMs: expect.any(Number),
      });
      const logs = inspect(
        captured.flatMap((spy) => spy.mock.calls),
        {
          depth: null,
        }
      );
      for (const value of [...new URLSearchParams(query).values(), suffix]) {
        expect(logs).not.toContain(value);
      }
    } finally {
      captured.forEach((spy) => spy.mockRestore());
    }
  }
);

describe('coming back from Google on the mounted Calendar', () => {
  it('renews an ended session and finishes the same connection once', async () => {
    signedIn(false);
    const signed = state();
    const refused = await visit(
      `${MOUNT}${CALLBACK}?state=${signed}&code=provider-code&scope=calendar`
    );

    expect(refused.status).toBe(302);
    expect(refused.headers.get('cache-control')).toContain('no-store');
    const login = target(refused);
    expect(login.origin + login.pathname).toBe('https://tuturuuu.com/login');
    const verify = new URL(login.searchParams.get('returnUrl') ?? '');
    expect(verify.pathname).toBe('/calendar/verify-token');
    // The provider's values stay out of every sign-in address.
    expect(login.href).not.toContain('provider-code');
    expect(login.href).not.toContain(signed.split('.')[1]);
    const parked = parkedOf(refused);
    for (const attribute of [
      `Path=/calendar${CALLBACK}`,
      'HttpOnly',
      'Secure',
      'SameSite=Lax',
      'Max-Age=300',
    ])
      expect(parked).toContain(attribute);
    expect(suppliers.route).not.toHaveBeenCalled();

    signedIn(true);
    const verified = await visit(verify.href);
    const resume = target(verified);
    expect(resume.href).toBe(`${MOUNT}${CALLBACK}?resume=${handleOf(signed)}`);

    const finished = await visit(resume.href, {
      cookie: `${sessionCookie()}; ${parked.split(';')[0]}`,
    });
    expect(target(finished).searchParams.get('connected')).toBe('true');
    expect(parkedOf(finished)).toContain('Max-Age=0');
    expect(suppliers.route).toHaveBeenCalledOnce();
    const handled = suppliers.route.mock.calls[0]![0];
    const query = new URL(handled.url).searchParams;
    expect(Object.fromEntries(query)).toEqual({
      code: 'provider-code',
      state: signed,
    });
    expect(handled.headers.get('cookie')).not.toContain(PARKED);
    expect(handled.headers.get('cookie')).not.toContain('web-owned-refresh');
  });

  it('leaves a return with a working session alone', async () => {
    signedIn(true);
    const response = await visit(
      `${MOUNT}${CALLBACK}?state=${state()}&code=provider-code`
    );
    expect(target(response).searchParams.get('connected')).toBe('true');
    expect(parkedOf(response)).toBe('');
  });

  it('asks for an owed second step on the way', async () => {
    signedIn(true);
    suppliers.appClaims.mockResolvedValue(null);
    const response = await visit(
      `${MOUNT}${CALLBACK}?state=${state()}&code=provider-code`
    );
    expect(target(response).pathname).toBe('/login');
    expect(target(response).searchParams.get('mfa')).toBe('totp');
    expect(suppliers.route).not.toHaveBeenCalled();
  });

  it.each([
    ['a forged state', () => 'forged.state', null],
    ['an expired state', () => state(Date.now() - 11 * 60_000), null],
  ])('never parks %s', async (_label, make) => {
    signedIn(false);
    const response = await visit(
      `${MOUNT}${CALLBACK}?state=${make()}&code=provider-code`
    );
    expect(parkedOf(response)).toBe('');
    expect(target(response).href).toBe(
      `${MOUNT}?provider=google&connect_error=session`
    );
  });

  it('stops after one renewal and drops the parked return', async () => {
    signedIn(false);
    const signed = state();
    const response = await visit(
      `${MOUNT}${CALLBACK}?resume=${handleOf(signed)}`,
      { cookie: `${sessionCookie()}; ${parkedPair(signed)}` }
    );
    expect(target(response).href).toBe(
      `${MOUNT}/${WS}?provider=google&connect_error=session`
    );
    expect(parkedOf(response)).toContain('Max-Age=0');
  });

  it('lets two tabs finish their own connection only', async () => {
    signedIn(true);
    const [first, second] = [state(), state()];
    const cookie = `${sessionCookie()}; ${parkedPair(first, 'one')}; ${parkedPair(second, 'two')}`;
    const response = await visit(
      `${MOUNT}${CALLBACK}?resume=${handleOf(first)}&code=theirs`,
      { cookie }
    );
    const handled = suppliers.route.mock.calls[0]![0];
    expect(new URL(handled.url).searchParams.getAll('code')).toEqual(['one']);
    expect(parkedOf(response)).toContain(handleOf(first));
    expect(response.headers.getSetCookie().join()).not.toContain(
      handleOf(second)
    );
  });

  it.each([
    [
      'a planted second copy',
      (signed: string) =>
        `${parkedPair(signed, 'planted')}; ${parkedPair(signed)}`,
    ],
    [
      'values of another attempt under this name',
      (signed: string) =>
        `${PARKED}${handleOf(signed)}=${parkedPair(state(), 'planted').split('=')[1]}`,
    ],
  ])('ignores %s', async (_label, cookies) => {
    signedIn(true);
    const signed = state();
    await visit(`${MOUNT}${CALLBACK}?resume=${handleOf(signed)}`, {
      cookie: `${sessionCookie()}; ${cookies(signed)}`,
    });
    const handled = suppliers.route.mock.calls[0]![0];
    expect(new URL(handled.url).search).toBe('');
  });

  it('asks Calendar to confirm the account after an app sign-out', async () => {
    signedIn(true);
    const response = await visit(
      `${MOUNT}${CALLBACK}?state=${state()}&code=provider-code`,
      { cookie: `${sessionCookie()}; __Host-tuturuuu_app_signed_out=1` }
    );
    expect(target(response).href).toBe(
      `${MOUNT}/${WS}?provider=google&connect_error=session`
    );
    expect(parkedOf(response)).toBe('');
    expect(suppliers.route).not.toHaveBeenCalled();
  });

  it('treats a final slash like the router and hides the address', async () => {
    signedIn(false);
    const response = await visit(
      `${MOUNT}${CALLBACK}/?state=${state()}&code=provider-code`
    );
    expect(target(response).pathname).toBe('/login');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
  });

  it.each([
    'application/json, text/html;q=0',
    'application/json, text/html;q=0.5',
    '*/*',
  ])('leaves the answer to a client that prefers %s', async (accept) => {
    signedIn(false);
    const response = await handleCalendarRequest(
      new Request(`${MOUNT}${CALLBACK}?state=${state()}&code=c`, {
        headers: { accept },
      }),
      env,
      ctx,
      telemetry
    );
    expect(response.status).toBe(401);
    expect(response.headers.get('location')).toBeNull();
  });

  it('keeps the refusal of a mount that is switched off', async () => {
    const response = await handleCalendarRequest(
      new Request(`${MOUNT}${CALLBACK}?state=${state()}&code=c`, {
        headers: {
          accept: 'text/html',
          'sec-fetch-dest': 'document',
          'sec-fetch-mode': 'navigate',
        },
      }),
      { ...env, TTR_ONE_ORIGIN_CALENDAR: 'off' },
      ctx,
      telemetry
    );
    expect(response.status).toBe(404);
    expect(response.headers.get('location')).toBeNull();
  });

  it('never runs the callback for HEAD', async () => {
    signedIn(true);
    const response = await handleCalendarRequest(
      new Request(`${MOUNT}${CALLBACK}?state=${state()}&code=c`, {
        method: 'HEAD',
        headers: { cookie: sessionCookie() },
      }),
      env,
      ctx,
      telemetry
    );
    expect(response.status).toBe(405);
    expect(suppliers.route).not.toHaveBeenCalled();
  });

  it.each([
    [400, {}, '', 'expired', `/${WS}`],
    [403, {}, '', 'account', ''],
    [
      409,
      { 'X-Calendar-Connect-Failure': 'provider_account' },
      '',
      'provider_account',
      `/${WS}`,
    ],
    [400, { 'X-Calendar-Connect-Failure': 'scope' }, '', 'scope', `/${WS}`],
    [400, {}, '&error=access_denied', 'cancelled', `/${WS}`],
    [503, {}, '', 'unavailable', `/${WS}`],
  ] as const)(
    'opens Calendar with a reason instead of a raw %i answer (%o%s)',
    async (status, headers, extra, reason, path) => {
      signedIn(true);
      suppliers.route.mockResolvedValue(
        Response.json({ error: 'raw' }, { status, headers })
      );
      const response = await visit(
        `${MOUNT}${CALLBACK}?state=${state()}&code=provider-code${extra}`
      );
      expect(response.status).toBe(302);
      expect(target(response).href).toBe(
        `${MOUNT}${path}?provider=google&connect_error=${reason}`
      );
    }
  );

  it.each([
    ['a script', 'cors', 'empty'],
    ['a frame', 'navigate', 'iframe'],
  ])('keeps the JSON refusal for %s', async (_label, mode, dest) => {
    signedIn(false);
    const response = await visit(
      `${MOUNT}${CALLBACK}?state=${state()}&code=provider-code`,
      { 'sec-fetch-mode': mode, 'sec-fetch-dest': dest }
    );
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'Unauthorized' });
    expect(parkedOf(response)).toBe('');
  });
});

it('renews an ended session before the connection starts', async () => {
  signedIn(false);
  const response = await visit(
    `${MOUNT}/api/v1/calendar/auth?wsId=${WS}&navigation=1&code=stray`
  );
  const verify = new URL(target(response).searchParams.get('returnUrl') ?? '');
  const again = new URL(
    verify.searchParams.get('nextUrl') ?? '',
    'https://tuturuuu.com'
  );
  expect(again.pathname).toBe('/api/v1/calendar/auth');
  expect(again.searchParams.get('wsId')).toBe(WS);
  expect(again.searchParams.has('code')).toBe(false);
  const second = await visit(`${MOUNT}${again.pathname}${again.search}`);
  expect(target(second).searchParams.get('connect_error')).toBe('session');
});

it('opens Calendar when Microsoft comes back to its registered host', async () => {
  signedIn(false);
  const response = await visit(
    `https://calendar.tuturuuu.com/api/v1/calendar/auth/microsoft/callback?code=${'c'.repeat(1200)}&state=${state(undefined, 'microsoft')}`,
    { cookie: '' }
  );
  expect(response.status).toBe(302);
  expect(target(response).pathname.endsWith(`/${WS}`)).toBe(true);
  expect(target(response).search).toBe(
    '?provider=microsoft&connect_error=session'
  );
});
