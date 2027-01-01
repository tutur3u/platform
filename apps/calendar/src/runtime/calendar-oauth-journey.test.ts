// @vitest-environment node
import { NextResponse } from 'next/dist/server/web/spec-extension/response';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CalendarTelemetryPort } from './request-telemetry.server';

const suppliers = vi.hoisted(() => ({
  start: vi.fn<(request: Request) => Promise<Response>>(),
  updateSession: vi.fn(),
  assurance: vi.fn(),
  appClaims: vi.fn(),
  tokenFetch: vi.fn<typeof fetch>(),
  context: vi.fn(),
  membership: vi.fn(),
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
vi.mock('@tuturuuu/google', () => ({
  OAuth2Client: vi.fn(function OAuth2Client(this: {
    setCredentials: () => void;
  }) {
    this.setCredentials = () => {};
  }),
  google: {
    calendar: () => ({
      calendarList: { list: async () => ({ data: { items: [] } }) },
    }),
    oauth2: () => ({
      userinfo: { get: async () => ({ data: { email: 'p@example.com' } }) },
    }),
  },
}));
vi.mock('@/lib/api-auth', () => ({
  resolveSessionAuthContext: suppliers.context,
}));
vi.mock('@tuturuuu/utils/workspace-helper', async (original) => ({
  ...(await original<object>()),
  verifyWorkspaceMembershipType: suppliers.membership,
}));
vi.mock('@tuturuuu/supabase/next/server', async () => {
  const { sharedFakeCalendarOAuthNonceLedger } =
    await import('../lib/calendar/calendar-oauth-nonce-ledger.test-utils');
  return {
    createClient: vi.fn(),
    createAdminClient: async () => sharedFakeCalendarOAuthNonceLedger().client,
  };
});

import {
  createSupabaseClient,
  createTokenResponse,
} from '../app/api/v1/calendar/auth/callback/fixtures.test.fixtures';
import { sharedFakeCalendarOAuthNonceLedger } from '../lib/calendar/calendar-oauth-nonce-ledger.test-utils';
import {
  createCalendarOAuthState,
  deriveCalendarOAuthPkce,
} from '../lib/calendar/calendar-oauth-state';
import { handleCalendarRequest } from './handler';

const SECRET = 'mock-provider-secret';
const MOUNT = 'https://tuturuuu.com/calendar';
const CALLBACK = `${MOUNT}/api/v1/calendar/auth/callback`;
const env = {
  ASSETS: { fetch: async () => new Response('asset') },
  TTR_ONE_ORIGIN_CALENDAR: 'on',
};
const telemetry: CalendarTelemetryPort = {
  setActor: () => {},
  cron: async (_options, handler) => handler(),
};
const session = `sb-fixture-auth-token=base64-${Buffer.from(
  JSON.stringify({ access_token: 'a.b.c', refresh_token: 'r', expires_at: 1 })
).toString('base64url')}`;

/** A browser that sends a cookie only below its path, like a real one. */
function browser() {
  const jar = new Map([['session', { pair: session, path: '/' }]]);
  return async (url: string) => {
    const { pathname } = new URL(url);
    const response = await handleCalendarRequest(
      new Request(url, {
        headers: {
          cookie: [...jar.values()]
            .filter(({ path }) => pathname.startsWith(path))
            .map(({ pair }) => pair)
            .join('; '),
          accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
          'sec-fetch-dest': 'document',
          'sec-fetch-mode': 'navigate',
        },
      }),
      env,
      { waitUntil: () => {} },
      telemetry
    );
    for (const cookie of response.headers.getSetCookie()) {
      const pair = cookie.split(';')[0] ?? '';
      const name = pair.split('=')[0] ?? '';
      const path = /Path=([^;]+)/u.exec(cookie)?.[1] ?? '/';
      if (/Max-Age=0/u.test(cookie)) jar.delete(name);
      else jar.set(name, { pair, path });
    }
    return new URL(response.headers.get('location') ?? 'about:blank');
  };
}
function signedInAs(user: string | null) {
  suppliers.updateSession.mockImplementation(async () => ({
    res: NextResponse.next(),
    claims: user ? { sub: user, exp: Date.now() / 1000 + 3600 } : null,
  }));
  suppliers.context.mockResolvedValue({
    ok: true,
    supabase: createSupabaseClient().client,
    user: { id: user },
  });
}
const flow = () =>
  createCalendarOAuthState(
    'google',
    { userId: 'person-1', wsId: 'workspace-1' },
    SECRET
  );

/** Comes back with an ended session, signs in and returns to the callback. */
async function comeBack(
  visit: ReturnType<typeof browser>,
  state: string,
  user: string
) {
  signedInAs(null);
  const login = await visit(`${CALLBACK}?code=mock-code&state=${state}`);
  signedInAs(user);
  return visit(login.searchParams.get('returnUrl') ?? '');
}

beforeEach(() => {
  vi.resetAllMocks();
  sharedFakeCalendarOAuthNonceLedger().reset();
  for (const level of ['log', 'warn', 'error'] as const)
    vi.spyOn(console, level).mockImplementation(() => {});
  vi.stubEnv('CALENDAR_DEPLOYMENT_PROFILE', 'production');
  vi.stubEnv('GOOGLE_CLIENT_ID', 'mock-client');
  vi.stubEnv('GOOGLE_CLIENT_SECRET', SECRET);
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://fixture.supabase.co');
  suppliers.appClaims.mockResolvedValue({ sub: 'person-1', exp: 9e9 });
  suppliers.assurance.mockResolvedValue(null);
  suppliers.membership.mockResolvedValue({ ok: true });
  suppliers.tokenFetch.mockImplementation(async () => createTokenResponse());
  vi.stubGlobal('fetch', suppliers.tokenFetch);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('the whole mounted return against a mock Google', () => {
  it('connects after the renewal, with the PKCE verifier of the flow, once', async () => {
    const visit = browser();
    const { nonce, state } = flow();
    const resume = await comeBack(visit, state, 'person-1');
    expect(suppliers.tokenFetch).not.toHaveBeenCalled();

    const done = await visit(resume.href);
    expect(done.href).toBe(
      `${MOUNT}/workspace-1?provider=google&connected=true`
    );
    expect(suppliers.tokenFetch).toHaveBeenCalledOnce();
    const form = new URLSearchParams(
      String(suppliers.tokenFetch.mock.calls[0]?.[1]?.body)
    );
    expect(form.get('code')).toBe('mock-code');
    expect(form.get('redirect_uri')).toBe(CALLBACK);
    expect(form.get('code_verifier')).toBe(
      deriveCalendarOAuthPkce('google', nonce, SECRET).codeVerifier
    );

    // Going back in the browser neither exchanges nor saves again.
    const again = await visit(`${CALLBACK}?code=mock-code&state=${state}`);
    expect(again.searchParams.get('connect_error')).toBe('expired');
    const resumedAgain = await visit(resume.href);
    expect(resumedAgain.searchParams.get('connect_error')).toBe('expired');
    expect(suppliers.tokenFetch).toHaveBeenCalledOnce();
  });

  it('refuses another person who signs in on the way', async () => {
    const visit = browser();
    const resume = await comeBack(visit, flow().state, 'person-2');
    const refused = await visit(resume.href);
    expect(refused.href).toBe(`${MOUNT}?provider=google&connect_error=account`);
    expect(suppliers.tokenFetch).not.toHaveBeenCalled();
  });

  it('refuses a person who left the workspace meanwhile', async () => {
    const visit = browser();
    suppliers.membership.mockResolvedValue({ ok: false });
    const resume = await comeBack(visit, flow().state, 'person-1');
    const refused = await visit(resume.href);
    expect(refused.searchParams.get('connect_error')).toBe('account');
    expect(suppliers.tokenFetch).not.toHaveBeenCalled();
  });
});
