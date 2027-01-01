import { NextResponse } from 'next/dist/server/web/spec-extension/response';
import type { NextRequest } from 'next/server';
import { createHash } from 'node:crypto';
import { handleCalendarRequest } from './handler';
import { expect, vi } from 'vitest';
import { sharedFakeCalendarOAuthNonceLedger } from '../lib/calendar/calendar-oauth-nonce-ledger.test-utils';

const fake = vi.hoisted(() => ({
  auth: { getUser: vi.fn(), getClaims: vi.fn() },
  admin: { getUserById: vi.fn() },
  updateSession: vi.fn(),
  member: vi.fn(),
  guard: vi.fn(),
  google: vi.fn<typeof fetch>(),
  microsoft: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  connections: vi.fn(),
  account: vi.fn(),
  providerEmail: vi.fn(),
  lookup: vi.fn(),
  limit: vi.fn(),
  profile: vi.fn(),
  row: {} as Record<string, string>,
  written: vi.fn(),
  updateError: vi.fn(),
}));
vi.mock('@tuturuuu/start-bridge/start/server-entry', () => ({
  createBridgeStartHandler: () => ({ fetch: vi.fn() }),
}));
vi.mock('@tanstack/react-start/server-only', () => ({}));
vi.mock('@tuturuuu/supabase/next/proxy', () => ({
  updateSession: fake.updateSession,
}));
vi.mock('../../../../packages/auth/src/proxy/supabase-app-claims', () => ({
  createAppSessionClaimsFromSupabaseClaims: async (claims: object) => claims,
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
  guardApiProxyRequest: async (
    req: NextRequest,
    options: { prefixBase: string }
  ) => {
    fake.guard(req);
    // Keep the actual assurance path while omitting external abuse stores.
    const { verifyProxyAssurance } =
      await import('../../../../packages/utils/src/api-proxy-assurance');
    return (await verifyProxyAssurance(req, options, false)).response;
  },
}));
vi.mock('@/lib/abuse-risk', () => ({
  resolveWebAbuseDecision: async () => ({}),
  enforceAdaptiveStepUpChallenge: async () => null,
  getAdaptiveRateLimitConfig: (config: unknown) => ({ config }),
  recordResponseAbuseSignal: () => {},
}));
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: fake.limit }));
vi.mock('@tuturuuu/utils/abuse-protection', async (original) => ({
  ...(await original<object>()),
  isIPBlocked: async () => null,
  recordApiAuthFailure: async () => {},
}));
vi.mock('@tuturuuu/utils/abuse-protection/user-suspension', () => ({
  checkUserSuspension: async () => ({ suspended: false }),
}));
vi.mock('@tuturuuu/utils/workspace-helper', async (original) => ({
  ...(await original<object>()),
  verifyWorkspaceMembershipType: fake.member,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createClient: async () => ({
    auth: fake.auth,
    from(table: string) {
      const filters = new Map<string, string | null>();
      const query = {
        select: () => query,
        eq: (key: string, value: string) => {
          filters.set(key, value);
          return query;
        },
        is: (key: string, value: null) => {
          filters.set(key, value);
          return query;
        },
        insert: fake.insert,
        update: fake.update,
        maybeSingle: async () =>
          table === 'workspaces'
            ? { data: { personal: true } }
            : fake.account(filters),
        single: async () => fake.lookup(filters),
      };
      return query;
    },
  }),
  createAdminClient: async () => ({
    schema: sharedFakeCalendarOAuthNonceLedger().client.schema,
    auth: { ...fake.auth, admin: fake.admin },
    from: (table: string) => {
      if (table === 'users')
        return {
          select: (fields: string) => ({
            eq: (key: string, value: string) => ({
              maybeSingle: () => fake.profile(fields, key, value),
            }),
          }),
        };
      if (table !== 'calendar_connections')
        throw new Error('unexpected admin table');
      return {
        insert: fake.connections,
        select: () => ({
          eq: () => ({ eq: async () => ({ data: [], error: null }) }),
        }),
      };
    },
  }),
}));
vi.mock('@tuturuuu/google', () => ({
  OAuth2Client: class {
    private options: { redirectUri: string };
    constructor(options: { redirectUri: string }) {
      this.options = options;
    }
    setCredentials() {}
    generateAuthUrl(params: Record<string, string>) {
      return (
        'https://accounts.google.com/o/oauth2/v2/auth?' +
        new URLSearchParams({
          ...params,
          redirect_uri: this.options.redirectUri,
        })
      );
    }
  },
  google: {
    oauth2: () => ({
      userinfo: {
        get: async () => ({ data: { email: fake.providerEmail() } }),
      },
    }),
    calendar: () => ({
      calendarList: {
        list: async () => ({ data: { items: [{ id: 'primary' }] } }),
      },
    }),
  },
}));
vi.mock('@tuturuuu/microsoft', () => ({
  ConfidentialClientApplication: class {
    getAuthCodeUrl(input: Record<string, string>) {
      return (
        'https://login.microsoftonline.com/common/oauth2/v2.0/authorize?' +
        new URLSearchParams({
          redirect_uri: input.redirectUri!,
          code_challenge: input.codeChallenge!,
          state: input.state!,
          prompt: input.prompt!,
          code_challenge_method: input.codeChallengeMethod!,
        })
      );
    }
    acquireTokenByCode = fake.microsoft;
    getTokenCache() {
      return {
        serialize: () =>
          JSON.stringify({
            RefreshToken: {
              key: {
                home_account_id: 'home',
                client_id: 'ms-client',
                credential_type: 'RefreshToken',
                secret: 'ms-refresh',
              },
            },
          }),
      };
    }
  },
  createGraphClient: () => ({
    api: () => ({ get: async () => ({ mail: fake.providerEmail() }) }),
  }),
  createMsalConfig: () => ({}),
  MICROSOFT_CALENDAR_SCOPES: ['Calendars.ReadWrite'],
}));
vi.mock('@tuturuuu/microsoft/calendar', () => ({
  fetchMicrosoftCalendars: async () => [{ id: 'primary' }],
}));

export { fake };
export const root = 'https://calendar.tuturuuu.com';
export const mount = 'https://tuturuuu.com/calendar';
export const auth = '/api/v1/calendar/auth';
export const wsId = '00000000-0000-4000-8000-0000000000aa';
export const accountId = '00000000-0000-4000-8000-0000000000bb';
export const token = 'eyJfixture.payload.signature';
export const cookie =
  'sb-fixture-auth-token=base64-' +
  Buffer.from(
    JSON.stringify({
      access_token: token,
      refresh_token: 'web-owned-refresh',
      expires_at: 9e9,
    })
  ).toString('base64url');

export function signedIn(id: string | null = 'person', owed = false) {
  const factors = [{ factor_type: 'totp', status: 'verified' }];
  const claims = id ? { sub: id, exp: 9e9, aal: owed ? 'aal1' : 'aal2' } : null;
  fake.auth.getUser.mockResolvedValue({
    data: { user: id ? { id, app_metadata: {}, factors } : null },
    error: null,
  });
  fake.auth.getClaims.mockResolvedValue({ data: { claims }, error: null });
  fake.updateSession.mockImplementation(async () => ({
    res: NextResponse.next(),
    claims,
  }));
}
export function setup() {
  vi.clearAllMocks();
  sharedFakeCalendarOAuthNonceLedger().reset();
  signedIn();
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://fixture.supabase.co');
  vi.stubEnv('GOOGLE_CLIENT_ID', 'google-client');
  vi.stubEnv('GOOGLE_CLIENT_SECRET', 'mock-google-secret');
  vi.stubEnv('GOOGLE_REDIRECT_URI', root + auth + '/callback');
  vi.stubEnv('MICROSOFT_CLIENT_ID', 'ms-client');
  vi.stubEnv('MICROSOFT_CLIENT_SECRET', 'mock-microsoft-secret');
  vi.stubEnv('MICROSOFT_REDIRECT_URI', root + auth + '/microsoft/callback');
  fake.member.mockResolvedValue({ ok: true });
  const account_email = 'owner@example.com';
  fake.providerEmail.mockReturnValue(account_email);
  fake.account.mockResolvedValue({ data: { account_email } });
  fake.lookup.mockResolvedValue({ data: null, error: { code: 'PGRST116' } });
  fake.insert.mockResolvedValue({ error: null });
  fake.connections.mockResolvedValue({ error: null });
  fake.limit.mockResolvedValue({ allowed: true, headers: {} });
  fake.admin.getUserById.mockImplementation(async (id: string) => ({
    data: { user: { id, email: 'signin@example.com' } },
  }));
  fake.profile.mockResolvedValue({ data: { display_name: 'Mai Nguyen' } });
  fake.row = {
    id: accountId,
    user_id: 'person',
    ws_id: wsId,
    provider: 'google',
    account_email,
  };
  fake.update.mockImplementation((fields) => {
    let matches = true;
    const update = {
      eq: (key: string, value: string) => {
        matches &&= fake.row[key] === value;
        return update;
      },
      select: async () => {
        const error = fake.updateError();
        if (error) return { data: null, error };
        if (matches) fake.written(fields);
        return { data: matches ? [{ id: fake.row.id }] : [], error: null };
      },
    };
    return update;
  });
  fake.microsoft.mockResolvedValue({
    scopes: ['Calendars.ReadWrite'],
    accessToken: 'ms-access',
    account: { homeAccountId: 'home' },
  });
  fake.google.mockImplementation(async () =>
    Response.json({
      access_token: 'g-access',
      refresh_token: 'g-refresh',
      expires_in: 3600,
      token_type: 'Bearer',
      scope: 'https://www.googleapis.com/auth/calendar',
    })
  );
  vi.stubGlobal('fetch', fake.google);
}

export const verifier = 'v'.repeat(43);
export const hash = (value: string) =>
  createHash('sha256').update(value).digest('base64url');
export const input = {
  wsId,
  provider: 'google',
  client: 'stable',
  codeChallenge: hash(verifier),
};
export const request = (url: string, init: RequestInit) =>
  handleCalendarRequest(
    new Request(url, init),
    {
      ASSETS: { fetch: async () => new Response('asset') },
      TTR_ONE_ORIGIN_CALENDAR: 'on',
    },
    { waitUntil: () => {} },
    { setActor: () => {}, cron: async (_options, handler) => handler() }
  );
export function post(
  base: string,
  action: string,
  body: unknown,
  origin = 'https://tuturuuu.com'
) {
  return request(base + auth + '/native/' + action, {
    method: 'POST',
    body: JSON.stringify(body),
    headers: {
      'content-type': 'application/json',
      'content-length': String(Buffer.byteLength(JSON.stringify(body))),
      ...(base === mount
        ? {
            cookie,
            origin,
            'sec-fetch-site':
              origin === new URL(base).origin ? 'same-origin' : 'cross-site',
          }
        : { authorization: 'Bearer ' + token }),
    },
  });
}
export async function start(
  base = mount,
  options: Partial<typeof input> & { accountId?: string } = {}
) {
  const res = await post(base, 'start', { ...input, ...options });
  expect(res.status).toBe(200);
  expect(res.headers.get('set-cookie') ?? '').not.toContain('ms_pkce_verifier');
  const { flowId, authUrl, expiresAt } = (await res.json()) as {
    flowId: string;
    authUrl: string;
    expiresAt: string;
  };
  expect(Date.parse(expiresAt) - Date.now()).toBeGreaterThan(590000);
  const query = new URL(authUrl).searchParams;
  expect(query.get('prompt')).toBe('consent');
  expect(query.get('code_challenge_method')).toBe('S256');
  expect(query.get('code_challenge')).not.toBe(input.codeChallenge);
  const callback = new URL(query.get('redirect_uri')!);
  callback.searchParams.set('state', query.get('state')!);
  return { flowId, callback, query };
}
export async function visit(callback: URL, extra = 'code=mock-provider-code') {
  const res = await request(callback.href + '&' + extra, {
    headers: {
      'sec-fetch-mode': 'navigate',
      'sec-fetch-dest': 'document',
      'accept-language': 'vi',
      authorization: 'Bearer ' + token,
      cookie:
        cookie +
        '; NEXT_LOCALE=en; ms_pkce_verifier=ignore; __Secure-calendar-oauth-return=ignore',
    },
  });
  expect(res.headers.has('set-cookie')).toBe(false);
  expect(res.headers.has('location')).toBe(false);
  expect(res.headers.get('referrer-policy')).toBe('no-referrer');
  expect(res.headers.get('cache-control')).toContain('no-store');
  expect(res.headers.get('content-language')).toBe('vi');
  const html = await res.text();
  expect(html).not.toContain('mock-provider-code');
  expect(html).not.toContain(callback.searchParams.get('state'));
  expect(html).not.toContain('evil');
  return { res, html };
}
export async function returned(callback: URL, extra?: string) {
  const { res, html } = await visit(callback, extra);
  expect(res.status).toBe(200);
  expect(html).toContain('Mở Tuturuuu');
  expect(html).not.toMatch(/<script|http-equiv|location\.|onload=/iu);
  return new URL(html.match(/href="([^"]+)"/u)![1]!.replaceAll('&amp;', '&'));
}
export async function journey(
  base = mount,
  options: Parameters<typeof start>[1] = {}
) {
  const { callback, flowId, query } = await start(base, options);
  const link = await returned(
    callback,
    'code=mock-provider-code&client=evil&flow=evil&ticket=evil&redirect_uri=evil&error_description=%3Cscript%3Eevil&resume=1'
  );
  expect(link.hostname).toBe('calendar-connected');
  expect(link.searchParams.get('flow')).toBe(flowId);
  const ticket = link.searchParams.get('ticket')!;
  expect(ticket).toMatch(/^[A-Za-z0-9._-]{1,8192}$/u);
  return { query, callback, body: { flowId, ticket, verifier } };
}
