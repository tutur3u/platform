import { describe, expect, it, vi } from 'vitest';
import {
  consumeAuthRecoveryWithInternalApi,
  listWebAccountsWithInternalApi,
  logoutAllWebAccountsWithInternalApi,
  logoutBrowserSessionWithInternalApi,
  logoutCurrentWebAccountWithInternalApi,
  passwordLoginWithInternalApi,
  removeWebAccountWithInternalApi,
  resolveCrossAppReturnUrlWithInternalApi,
  saveCurrentWebAccountWithInternalApi,
  switchWebAccountWithInternalApi,
} from './auth';

function createJsonResponse(
  payload: unknown,
  init: { headers?: HeadersInit; ok?: boolean; status?: number } = {}
) {
  return {
    headers: new Headers(init.headers),
    json: async () => payload,
    ok: init.ok ?? true,
    status: init.status ?? 200,
  };
}

describe('auth internal API helpers', () => {
  it('exposes registered origin recovery from an invalid callback response', async () => {
    const payload = {
      error: 'Invalid returnUrl',
      registeredOriginFallback: {
        appName: 'Partner',
        origin: 'https://app.example',
      },
    };
    const result = await resolveCrossAppReturnUrlWithInternalApi(
      { returnUrl: 'https://app.example/invalid-path' },
      {
        baseUrl: 'https://internal.example.com',
        fetch: async () => Response.json(payload, { status: 400 }),
      }
    );
    expect(result).toEqual(payload);
  });

  it.each([429, 502])(
    'treats an HTTP %s response as a lookup failure even with invalid-link text',
    async (status) => {
      await expect(
        resolveCrossAppReturnUrlWithInternalApi(
          { returnUrl: 'https://app.example/callback' },
          {
            baseUrl: 'https://internal.example.com',
            fetch: async () =>
              Response.json({ error: 'Invalid returnUrl' }, { status }),
          }
        )
      ).rejects.toThrow(`Internal API request failed: ${status}`);
    }
  );

  it('sends password login with CAPTCHA through the centralized auth API route', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      createJsonResponse({
        success: true,
      })
    );
    const payload = {
      captchaToken: 'captcha-token',
      client: 'web' as const,
      email: 'person@example.com',
      locale: 'en',
      password: 'password123',
    };

    await passwordLoginWithInternalApi(payload, {
      baseUrl: 'https://internal.example.com',
      fetch: fetchMock as unknown as typeof fetch,
    });

    expect(fetchMock).toHaveBeenCalledWith(
      'https://internal.example.com/api/v1/auth/password-login',
      expect.objectContaining({
        body: JSON.stringify(payload),
        cache: 'no-store',
        method: 'POST',
      })
    );
  });

  it('preserves Retry-After on password login rate-limit responses', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      createJsonResponse(
        {
          error: 'Too Many Requests',
          message: 'Rate limit exceeded',
        },
        {
          headers: { 'Retry-After': '35' },
          ok: false,
          status: 429,
        }
      )
    );

    const result = await passwordLoginWithInternalApi(
      {
        captchaToken: 'captcha-token',
        client: 'web',
        email: 'person@example.com',
        locale: 'en',
        password: 'password123',
      },
      {
        baseUrl: 'https://internal.example.com',
        fetch: fetchMock as unknown as typeof fetch,
      }
    );

    expect(result).toMatchObject({
      error: 'Too Many Requests',
      retryAfter: 35,
    });
  });

  it('submits auth recovery codes through the centralized auth API route', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      createJsonResponse({
        redirectTo: '/en/onboarding',
        success: true,
      })
    );
    const payload = {
      code: '123456',
      email: 'person@example.com',
      locale: 'en',
      next: '/en/personal',
    };

    await consumeAuthRecoveryWithInternalApi(payload, {
      baseUrl: 'https://internal.example.com',
      fetch: fetchMock as unknown as typeof fetch,
    });

    expect(fetchMock).toHaveBeenCalledWith(
      'https://internal.example.com/api/v1/auth/recovery/consume',
      expect.objectContaining({
        body: JSON.stringify(payload),
        cache: 'no-store',
        method: 'POST',
      })
    );
  });

  it('loads web multi-account summaries without caching', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      createJsonResponse({
        accounts: [],
        activeAccountId: null,
      })
    );

    await listWebAccountsWithInternalApi({
      baseUrl: 'https://internal.example.com',
      fetch: fetchMock as unknown as typeof fetch,
    });

    expect(fetchMock).toHaveBeenCalledWith(
      'https://internal.example.com/api/v1/auth/accounts',
      expect.objectContaining({
        cache: 'no-store',
        credentials: 'include',
      })
    );
  });

  it('saves the current web account through the server vault route', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      createJsonResponse({
        accounts: [],
        activeAccountId: 'user-1',
        success: true,
      })
    );
    const payload = {
      returnUrl: '/en/personal/tasks',
      route: '/en/personal/tasks',
    };

    await saveCurrentWebAccountWithInternalApi(payload, {
      baseUrl: 'https://internal.example.com',
      fetch: fetchMock as unknown as typeof fetch,
    });

    expect(fetchMock).toHaveBeenCalledWith(
      'https://internal.example.com/api/v1/auth/accounts/current',
      expect.objectContaining({
        body: JSON.stringify(payload),
        cache: 'no-store',
        credentials: 'include',
        method: 'POST',
      })
    );
  });

  it('switches web accounts through the server vault route', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      createJsonResponse({
        accounts: [],
        activeAccountId: 'user-2',
        success: true,
      })
    );

    await switchWebAccountWithInternalApi(
      'user-2',
      {
        currentRoute: '/en/personal/tasks',
        targetRoute: '/en/personal/calendar',
      },
      {
        baseUrl: 'https://internal.example.com',
        fetch: fetchMock as unknown as typeof fetch,
      }
    );

    expect(fetchMock).toHaveBeenCalledWith(
      'https://internal.example.com/api/v1/auth/accounts/switch',
      expect.objectContaining({
        credentials: 'include',
        method: 'POST',
      })
    );

    const [, requestInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(requestInit.body))).toEqual({
      accountId: 'user-2',
      currentRoute: '/en/personal/tasks',
      targetRoute: '/en/personal/calendar',
    });
  });

  it.each([
    [500, { error: 'Failed to log out accounts', diagnosticCode: 'fixture' }],
    [500, { success: true }],
    [200, { success: false }],
    [200, {}],
  ] as const)(
    'requires confirmed logout-all success for HTTP %i with %o',
    async (status, body) => {
      await expect(
        logoutAllWebAccountsWithInternalApi({
          baseUrl: 'https://internal.example.com',
          fetch: async () => Response.json(body, { status }),
        })
      ).rejects.toThrow('Incomplete logout');
    }
  );

  it.each([
    {
      path: 'logout',
      method: 'POST',
      mutate: logoutCurrentWebAccountWithInternalApi,
    },
    {
      path: 'logout-all',
      method: 'POST',
      mutate: logoutAllWebAccountsWithInternalApi,
    },
    {
      path: 'user-2',
      method: 'DELETE',
      mutate: (
        options: Parameters<typeof removeWebAccountWithInternalApi>[1]
      ) => removeWebAccountWithInternalApi('user-2', options),
    },
  ])(
    'uses JSON headers for the bodyless $method /$path',
    async ({ path, method, mutate }) => {
      const fetchMock = vi.fn().mockResolvedValue(
        createJsonResponse({
          accounts: [],
          activeAccountId: null,
          success: true,
        })
      );

      await mutate({
        baseUrl: 'https://internal.example.com',
        fetch: fetchMock as unknown as typeof fetch,
      });

      expect(fetchMock).toHaveBeenCalledWith(
        `https://internal.example.com/api/v1/auth/accounts/${path}`,
        expect.objectContaining({
          cache: 'no-store',
          credentials: 'include',
          headers: expect.any(Headers),
          method,
        })
      );
      expect(
        new Headers(fetchMock.mock.calls[0]?.[1]?.headers).get('content-type')
      ).toBe('application/json');
    }
  );

  it('logs out the browser session through the legacy session route facade', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      createJsonResponse({
        success: true,
      })
    );

    await logoutBrowserSessionWithInternalApi({
      baseUrl: 'https://internal.example.com',
      fetch: fetchMock as unknown as typeof fetch,
    });

    expect(fetchMock).toHaveBeenCalledWith(
      'https://internal.example.com/api/auth/logout',
      expect.objectContaining({
        cache: 'no-store',
        method: 'POST',
      })
    );
  });
});
