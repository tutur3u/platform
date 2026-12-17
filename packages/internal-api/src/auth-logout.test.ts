import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  logoutBrowserSessionWithInternalApi,
  logoutSatelliteAppWithInternalApi,
  signOutBrowserSession,
} from './auth-logout';

describe('logout transports', () => {
  it.each([
    [
      'app-only',
      logoutSatelliteAppWithInternalApi,
      'https://learn.tuturuuu.com',
    ],
    [
      'current browser',
      logoutBrowserSessionWithInternalApi,
      'https://tuturuuu.com',
    ],
  ] as const)(
    'posts %s logout once with credentials to the chosen origin',
    async (_scope, logout, baseUrl) => {
      const fetchMock = vi
        .fn<typeof fetch>()
        .mockResolvedValue(Response.json({ success: true }));
      await expect(logout({ baseUrl, fetch: fetchMock })).resolves.toEqual({
        success: true,
      });
      expect(fetchMock).toHaveBeenCalledOnce();
      expect(fetchMock).toHaveBeenCalledWith(
        `${baseUrl}/api/auth/logout`,
        expect.objectContaining({
          cache: 'no-store',
          credentials: 'include',
          method: 'POST',
        })
      );
    }
  );

  it('rejects a denied app logout without silently treating it as success or retrying', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json({ error: 'Denied' }, { status: 403 }));
    await expect(
      logoutSatelliteAppWithInternalApi({
        baseUrl: 'https://learn.tuturuuu.com',
        fetch: fetchMock,
      })
    ).rejects.toBeTruthy();
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});

describe('signOutBrowserSession', () => {
  const setup = (fetchResult: () => Promise<Response>) => {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: unknown) => {
        calls.push(`POST ${new URL(String(input), 'https://t.test').pathname}`);
        return fetchResult();
      })
    );
    const auth = {
      signOut: vi.fn(async ({ scope }: { scope: string }) => {
        calls.push(`client ${scope}`);
        return { error: null };
      }),
    };
    return { auth, calls };
  };
  afterEach(() => vi.unstubAllGlobals());

  it('ends the session on the server before the page forgets it', async () => {
    const { auth, calls } = setup(async () => Response.json({ success: true }));
    await signOutBrowserSession(auth);
    expect(calls).toEqual(['POST /api/auth/logout', 'client local']);
  });

  it('signs out the other devices first when asked to', async () => {
    const { auth, calls } = setup(async () => Response.json({ success: true }));
    await signOutBrowserSession(auth, { everywhere: true });
    expect(calls).toEqual([
      'client others',
      'POST /api/auth/logout',
      'client local',
    ]);
  });

  it('clears the page and reports the failure when the server is unreachable', async () => {
    const offline = new TypeError('offline');
    const { auth } = setup(async () => {
      throw offline;
    });
    const { error } = await signOutBrowserSession(auth);
    expect(error).toBeTruthy();
    expect(auth.signOut).toHaveBeenCalledExactlyOnceWith({ scope: 'local' });
  });

  it('reports a refused server sign-out', async () => {
    const { auth, calls } = setup(async () =>
      Response.json({ error: 'Unavailable' }, { status: 503 })
    );
    expect((await signOutBrowserSession(auth)).error).toBeTruthy();
    expect(calls.at(-1)).toBe('client local');
  });

  it.each(['returned', 'thrown'])(
    'reports a %s failure to sign out the other devices, and still ends this one',
    async (kind) => {
      const { auth, calls } = setup(async () =>
        Response.json({ success: true })
      );
      const failure = new Error('others');
      auth.signOut.mockImplementationOnce(async () => {
        if (kind === 'thrown') throw failure;
        return { error: failure as never };
      });
      await expect(
        signOutBrowserSession(auth, { everywhere: true })
      ).resolves.toEqual({ error: failure });
      expect(calls).toEqual(['POST /api/auth/logout', 'client local']);
    }
  );
});
