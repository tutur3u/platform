import { logoutBrowserSessionWithInternalApi } from '@tuturuuu/internal-api/auth';
import { PRODUCTION_INTERNAL_APP_DOMAINS } from '@tuturuuu/utils/internal-domains';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const signOut = vi.fn();
  return {
    signOut,
    createClient: vi.fn(),
    client: { auth: { signOut } },
    resolve: vi.fn(),
    revoke: vi.fn(),
  };
});
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createClient: mocks.createClient,
}));
vi.mock('@tuturuuu/supabase/next/auth-session-user', () => ({
  resolveAuthenticatedSessionUser: mocks.resolve,
}));
vi.mock('@/lib/auth/sign-out-credentials', () => ({
  revokeSignOutCredentials: mocks.revoke,
}));

import { guardAccountMutation } from '@/legacy-api-routes/v1/auth/accounts/cors';
import { POST } from './route';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.createClient.mockReturnValue(mocks.client);
  mocks.resolve.mockResolvedValue({ user: { id: 'fixture-current-account' } });
  mocks.signOut.mockResolvedValue({ error: null });
  mocks.revoke.mockResolvedValue(undefined);
});

function logoutRequest(
  origin: string | null = 'https://tuturuuu.com',
  headers: Record<string, string> = {}
) {
  return new Request('https://tuturuuu.com/api/auth/logout', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      ...(origin !== null ? { origin } : {}),
      ...headers,
    },
  });
}

describe('current-account browser logout', () => {
  it.each(['https://tuturuuu.com', 'https://workspace.tuturuuu.com'])(
    'accepts the browser transport used by Web, desktop Web views and Workspace from %s',
    async (origin) => {
      const transport = vi.fn<typeof fetch>(async (input, init) => {
        const request = new Request(input, init);
        expect(new URL(request.url).pathname).toBe('/api/auth/logout');
        expect(request.method).toBe('POST');
        expect(request.credentials).toBe('include');
        expect(request.body).toBeNull();
        // Fetch supplies Origin in the browser. The injected transport runs in Node.
        request.headers.set('origin', origin);
        return POST(request);
      });
      await expect(
        logoutBrowserSessionWithInternalApi({
          baseUrl: origin,
          fetch: transport,
        })
      ).resolves.toEqual({ success: true });
      expect(transport).toHaveBeenCalledOnce();
      expect(mocks.signOut).toHaveBeenCalledExactlyOnceWith({ scope: 'local' });
    }
  );

  it.each(PRODUCTION_INTERNAL_APP_DOMAINS)(
    'checks the bodyless browser POST from $url against account logout policy',
    async ({ url }) => {
      const response = await POST(logoutRequest(url));
      if (
        url === 'https://mastermind.tuturuuu.com' ||
        url === 'https://nova.ai.vn'
      ) {
        expect(response.status).toBe(403);
        expect(mocks.createClient).not.toHaveBeenCalled();
        expect(response.headers.getSetCookie()).toEqual([]);
        return;
      }
      expect(response.status).toBe(200);
      expect(response.headers.get('access-control-allow-origin')).toBe(url);
      expect(mocks.signOut).toHaveBeenCalledExactlyOnceWith({ scope: 'local' });
    }
  );

  it('accepts a missing Origin only for same-origin browser fetches', async () => {
    const response = await POST(
      logoutRequest(null, { 'sec-fetch-site': 'same-origin' })
    );
    expect(response.status).toBe(200);
    expect(response.headers.has('access-control-allow-origin')).toBe(false);
    expect(mocks.signOut).toHaveBeenCalledExactlyOnceWith({ scope: 'local' });
  });

  it('ends the session for the desktop app, which has no page', async () => {
    const action = { 'x-tuturuuu-account-action': '1' };
    const response = await POST(logoutRequest(null, action));
    expect(response.status).toBe(200);
    expect(response.headers.has('access-control-allow-origin')).toBe(false);
    expect(mocks.signOut).toHaveBeenCalledExactlyOnceWith({ scope: 'local' });

    mocks.createClient.mockClear();
    for (const [origin, headers] of [
      ['https://attacker.invalid', action],
      [null, { ...action, 'sec-fetch-site': 'cross-site' }],
      [null, { ...action, referer: 'https://attacker.invalid/' }],
    ] as const) {
      expect((await POST(logoutRequest(origin, headers))).status).toBe(403);
    }
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it('keeps the explicit Origin and JSON requirements for account mutations', () => {
    const request = new Request('https://tuturuuu.com/api/v1/auth/accounts', {
      method: 'POST',
      headers: {
        'sec-fetch-site': 'same-origin',
        'content-type': 'application/json',
      },
    });
    expect(guardAccountMutation(request)?.status).toBe(403);
    request.headers.set('origin', 'https://tuturuuu.com');
    expect(guardAccountMutation(request)).toBeNull();
    request.headers.delete('content-type');
    expect(guardAccountMutation(request)?.status).toBe(415);
  });

  it.each([
    null,
    '',
    'same-site',
    'cross-site',
    'none',
    'Same-Origin',
    'same-origin, same-site',
  ])(
    'rejects missing Origin with Sec-Fetch-Site %s before session work',
    async (site) => {
      const response = await POST(
        logoutRequest(null, site === null ? {} : { 'sec-fetch-site': site })
      );
      expect(response.status).toBe(403);
      expect(response.headers.getSetCookie()).toEqual([]);
      expect(mocks.createClient).not.toHaveBeenCalled();
    }
  );

  it.each([
    '',
    'null',
    'https://unregistered.tuturuuu.com',
    'https://tuturuuu.com.attacker.invalid',
    'https://tuturuuu.com/',
    'http://tuturuuu.com',
    'https://tuturuuu.com:8443',
    'app://desktop',
    'tuturuuu://mobile',
  ])(
    'rejects origin %s before any session work, even without cookies',
    async (origin) => {
      const cases: Record<string, string>[] = [
        {},
        { cookie: 'session=fixture' },
        { authorization: 'Bearer fixture', 'sec-fetch-site': 'same-origin' },
      ];
      for (const headers of cases) {
        const response = await POST(logoutRequest(origin, headers));
        expect(response.status).toBe(403);
        expect(response.headers.getSetCookie()).toEqual([]);
        expect(response.headers.has('access-control-allow-origin')).toBe(false);
      }
      expect(mocks.createClient).not.toHaveBeenCalled();
      expect(mocks.resolve).not.toHaveBeenCalled();
      expect(mocks.revoke).not.toHaveBeenCalled();
      expect(mocks.signOut).not.toHaveBeenCalled();
    }
  );

  it('uses local scope and the verified current account, not global or all-account logout', async () => {
    const response = await POST(logoutRequest());
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ success: true });
    expect(mocks.revoke).toHaveBeenCalledWith(
      'fixture-current-account',
      mocks.client
    );
    expect(mocks.signOut).toHaveBeenCalledExactlyOnceWith({ scope: 'local' });
  });

  it('reports a failed local sign-out instead of claiming success', async () => {
    mocks.signOut.mockResolvedValue({ error: { message: 'Fixture failure' } });
    const response = await POST(logoutRequest());
    expect(response.status).toBe(500);
    expect(response.headers.getSetCookie()).toEqual([]);
    expect((await response.json()).success).not.toBe(true);
  });
});
