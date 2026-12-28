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
      ...(origin ? { origin } : {}),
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

  it.each([
    null,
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
      for (const headers of [
        {},
        { cookie: 'session=fixture' },
        { authorization: 'Bearer fixture', 'sec-fetch-site': 'same-origin' },
      ] as const) {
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
    const worlds = response.headers
      .getSetCookie()
      .filter((value) => value.startsWith('__Secure-worlds_'));
    expect(worlds).toHaveLength(3);
    for (const key of ['session', 'login_state', 'join']) {
      const deletion = worlds.find((value) =>
        value.startsWith(`__Secure-worlds_${key}=;`)
      );
      expect(deletion?.split('; ')).toEqual(
        expect.arrayContaining(['Path=/worlds', 'Max-Age=0', 'Secure'])
      );
    }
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
