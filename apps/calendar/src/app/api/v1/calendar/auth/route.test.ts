import { withBridgeRequest } from '@tuturuuu/start-bridge/request-context';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  generatedAuthUrlInputs,
  normalizeWorkspaceIdMock,
  oauthConstructors,
  resolveSessionAuthContextMock,
  verifyWorkspaceMembershipTypeMock,
} = vi.hoisted(() => ({
  generatedAuthUrlInputs: [] as Array<Record<string, unknown>>,
  normalizeWorkspaceIdMock: vi.fn(),
  oauthConstructors: [] as Array<Record<string, unknown>>,
  resolveSessionAuthContextMock: vi.fn(),
  verifyWorkspaceMembershipTypeMock: vi.fn(),
}));

vi.mock('@tuturuuu/google', () => ({
  OAuth2Client: vi.fn(function OAuth2Client(
    this: { generateAuthUrl: (input: Record<string, unknown>) => string },
    options: Record<string, unknown>
  ) {
    oauthConstructors.push(options);
    this.generateAuthUrl = (input: Record<string, unknown>) => {
      generatedAuthUrlInputs.push(input);
      const url = new URL('https://accounts.google.test/o/oauth2/v2/auth');
      url.searchParams.set('client_id', String(options.clientId));
      url.searchParams.set('redirect_uri', String(options.redirectUri));
      url.searchParams.set('state', String(input.state));

      for (const [key, value] of Object.entries(input)) {
        if (value === undefined || value === null) continue;
        if (Array.isArray(value)) {
          url.searchParams.set(key, value.join(' '));
          continue;
        }
        url.searchParams.set(key, String(value));
      }

      return url.toString();
    };
  }),
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  verifyWorkspaceMembershipType: verifyWorkspaceMembershipTypeMock,
}));

vi.mock('@/lib/api-auth', () => ({
  resolveSessionAuthContext: resolveSessionAuthContextMock,
}));

vi.mock('@/lib/workspace-helper', () => ({
  normalizeWorkspaceId: normalizeWorkspaceIdMock,
}));

import {
  deriveCalendarOAuthPkce,
  verifyCalendarOAuthState,
} from '@/lib/calendar/calendar-oauth-state';
import { GET } from './route';

// Switched-off Google accounts of the caller, as the route reads them. There
// is no `not`: the reason an account is off must not narrow the lookup.
function sessionClient(inactive: unknown[] = [], accountEmail?: string) {
  const query: Record<string, unknown> = {};
  for (const method of ['select', 'eq']) query[method] = () => query;
  query.maybeSingle = async () => ({
    data: accountEmail ? { account_email: accountEmail } : null,
    error: null,
  });
  query.limit = async () => ({ data: inactive, error: null });
  return { from: () => query };
}

describe('Google Calendar auth route', () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
    generatedAuthUrlInputs.length = 0;
    oauthConstructors.length = 0;
    vi.stubEnv('GOOGLE_CLIENT_ID', 'google-client-id');
    vi.stubEnv('GOOGLE_CLIENT_SECRET', 'google-client-secret');
    normalizeWorkspaceIdMock.mockResolvedValue('workspace-1');
    resolveSessionAuthContextMock.mockResolvedValue({
      ok: true,
      supabase: sessionClient(),
      user: { id: 'user-1' },
    });
    verifyWorkspaceMembershipTypeMock.mockResolvedValue({ ok: true });
  });

  it('keeps mounted reconnect on the apex and signs the selected account', async () => {
    vi.stubEnv('CALENDAR_DEPLOYMENT_PROFILE', 'production');
    vi.stubEnv(
      'GOOGLE_REDIRECT_URI',
      'https://calendar.tuturuuu.com/api/v1/calendar/auth/callback'
    );
    const accountId = '00000000-0000-4000-8000-000000000001';
    resolveSessionAuthContextMock.mockResolvedValue({
      ok: true,
      supabase: sessionClient([], 'person@example.com'),
      user: { id: 'user-1' },
    });
    const request = new NextRequest(
      `https://tuturuuu.com/calendar/api/v1/calendar/auth?wsId=personal&accountId=${accountId}`
    );
    const response = await withBridgeRequest(
      { request, appBase: '/calendar' },
      () => GET(request)
    );
    expect(response.status).toBe(200);
    const { authUrl } = await response.json();
    const params = new URL(authUrl).searchParams;
    expect(params.get('redirect_uri')).toBe(
      'https://tuturuuu.com/calendar/api/v1/calendar/auth/callback'
    );
    expect(params.get('login_hint')).toBe('person@example.com');
    expect(params.get('prompt')).toBe('consent');
    expect(
      verifyCalendarOAuthState(
        'google',
        params.get('state'),
        'google-client-secret'
      )
    ).toMatchObject({ ok: true, accountId });
  });

  it('refuses a reconnect target outside the visible accounts', async () => {
    const response = await GET(
      new NextRequest(
        'https://tuturuuu.com/api/v1/calendar/auth?wsId=personal&accountId=00000000-0000-4000-8000-000000000001'
      )
    );
    expect(response.status).toBe(404);
    expect(generatedAuthUrlInputs).toEqual([]);
  });

  it('forces consent when the reconnect prompt asks for it', async () => {
    const response = await GET(
      new NextRequest(
        'https://tuturuuu.com/api/v1/calendar/auth?wsId=personal&reconnect=1'
      )
    );
    const { authUrl } = (await response.json()) as { authUrl: string };
    expect(new URL(authUrl).searchParams.get('prompt')).toBe('consent');
  });

  it('forces consent when an account here is disconnected or quarantined', async () => {
    resolveSessionAuthContextMock.mockResolvedValue({
      ok: true,
      supabase: sessionClient([{ id: 'inactive' }]),
      user: { id: 'user-1' },
    });
    const response = await GET(
      new NextRequest('https://tuturuuu.com/api/v1/calendar/auth?wsId=personal')
    );
    const { authUrl } = (await response.json()) as { authUrl: string };
    expect(new URL(authUrl).searchParams.get('prompt')).toBe('consent');
    expect(generatedAuthUrlInputs[0]).toMatchObject({
      access_type: 'offline',
      prompt: 'consent',
    });
  });

  it.each(['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'] as const)(
    'fails closed when %s is missing',
    async (environmentVariable) => {
      vi.stubEnv(environmentVariable, '');

      const response = await GET(
        new NextRequest(
          'https://calendar.tuturuuu.com/api/v1/calendar/auth?wsId=personal'
        )
      );

      expect(response.status).toBe(503);
      await expect(response.json()).resolves.toEqual({
        code: 'google_calendar_not_configured',
        error: 'Google Calendar integration is not configured',
      });
      expect(oauthConstructors).toHaveLength(0);
    }
  );

  it('starts in production with no Calendar, Web, redirect or Upstash env vars', async () => {
    vi.resetModules();
    vi.stubEnv('NODE_ENV', 'production');
    for (const key of [
      'CALENDAR_APP_URL',
      'NEXT_PUBLIC_CALENDAR_APP_URL',
      'BASE_URL',
      'GOOGLE_REDIRECT_URI',
      'WEB_APP_URL',
      'NEXT_PUBLIC_WEB_APP_URL',
      'NEXT_PUBLIC_APP_URL',
      'UPSTASH_REDIS_REST_URL',
      'UPSTASH_REDIS_REST_TOKEN',
    ]) {
      vi.stubEnv(key, '');
    }
    const { GET: productionGET } = await import('./route');

    const response = await productionGET(
      new NextRequest(
        'https://attacker.example/api/v1/calendar/auth?wsId=personal',
        {
          headers: {
            host: 'attacker.example',
            'x-forwarded-host': 'attacker.example',
            'x-forwarded-proto': 'https',
          },
        }
      )
    );
    const body = (await response.json()) as { authUrl: string };

    expect(response.status).toBe(200);
    expect(new URL(body.authUrl).searchParams.get('redirect_uri')).toBe(
      'https://calendar.tuturuuu.com/api/v1/calendar/auth/callback'
    );
  });

  it('does not emit 0.0.0.0 in the Google redirect URI', async () => {
    vi.stubEnv(
      'GOOGLE_REDIRECT_URI',
      'http://0.0.0.0:7803/api/v1/calendar/auth/callback'
    );
    vi.stubEnv('WEB_APP_URL', 'https://tuturuuu.com');

    const response = await GET(
      new NextRequest('http://0.0.0.0:7803/api/v1/calendar/auth?wsId=personal')
    );
    const body = (await response.json()) as { authUrl: string };
    const redirectUri = new URL(body.authUrl).searchParams.get('redirect_uri');

    expect(response.status).toBe(200);
    expect(new URL(body.authUrl).searchParams.get('client_id')).toBe(
      'google-client-id'
    );
    expect(redirectUri).toBe(
      'https://tuturuuu.com/api/v1/calendar/auth/callback'
    );
    expect(body.authUrl).not.toContain('0.0.0.0');
  });

  it('keeps a valid localhost Google redirect URI for development', async () => {
    vi.stubEnv(
      'GOOGLE_REDIRECT_URI',
      'http://localhost:7803/api/v1/calendar/auth/callback'
    );

    const response = await GET(
      new NextRequest('http://0.0.0.0:7803/api/v1/calendar/auth?wsId=personal')
    );
    const body = (await response.json()) as { authUrl: string };

    expect(new URL(body.authUrl).searchParams.get('redirect_uri')).toBe(
      'http://localhost:7803/api/v1/calendar/auth/callback'
    );
  });

  it('requests offline access without forcing consent on normal reconnects', async () => {
    const response = await GET(
      new NextRequest('https://tuturuuu.com/api/v1/calendar/auth?wsId=personal')
    );
    const body = (await response.json()) as { authUrl: string };
    const authUrl = new URL(body.authUrl);

    expect(response.status).toBe(200);
    expect(authUrl.searchParams.get('access_type')).toBe('offline');
    expect(authUrl.searchParams.get('include_granted_scopes')).toBe('true');
    expect(authUrl.searchParams.has('prompt')).toBe(false);
    expect(generatedAuthUrlInputs[0]).toMatchObject({
      access_type: 'offline',
      include_granted_scopes: true,
    });
    expect(generatedAuthUrlInputs[0]).not.toHaveProperty('prompt');
  });

  it('issues a signed state bound to the initiating user and workspace', async () => {
    const response = await GET(
      new NextRequest('https://tuturuuu.com/api/v1/calendar/auth?wsId=personal')
    );
    const body = (await response.json()) as { authUrl: string };
    const state = new URL(body.authUrl).searchParams.get('state');

    expect(response.status).toBe(200);
    expect(state).not.toBe('workspace-1');
    const verified = verifyCalendarOAuthState(
      'google',
      state,
      'google-client-secret'
    );
    expect(verified).toMatchObject({
      ok: true,
      userId: 'user-1',
      wsId: 'workspace-1',
    });
    if (!verified.ok) throw new Error('expected a verified state');
    expect(generatedAuthUrlInputs[0]).toMatchObject({
      code_challenge: deriveCalendarOAuthPkce(
        'google',
        verified.nonce,
        'google-client-secret'
      ).codeChallenge,
      code_challenge_method: 'S256',
    });
    expect(verifyCalendarOAuthState('google', state, 'other-secret')).toEqual({
      ok: false,
      reason: 'signature',
    });
  });
});
