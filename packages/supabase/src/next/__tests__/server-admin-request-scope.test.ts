import { createServerClient } from '@supabase/ssr';
import { cookies, headers } from 'next/headers';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createAdminClient, createClient } from '../server';

vi.mock('@supabase/ssr', () => ({
  createServerClient: vi.fn(),
  createBrowserClient: vi.fn(),
}));
vi.mock('next/headers', () => ({ cookies: vi.fn(), headers: vi.fn() }));
vi.mock('../common', () => ({
  checkEnvVariables: () => ({
    url: 'https://test.supabase.co',
    key: 'test-publishable-key',
  }),
  getSupabaseCookieOptions: () => ({ path: '/' }),
  getSupabaseAuthCookieUrls: (url: string) => [url],
}));
vi.mock('#secret-env', () => ({
  checkSecretEnvVariables: () => ({
    url: 'https://test.supabase.co',
    key: 'test-secret-key',
  }),
}));

describe('admin client outside the request scope', () => {
  beforeEach(() => {
    vi.mocked(createServerClient).mockReturnValue({} as never);
    vi.mocked(headers).mockRejectedValue(new Error('no request scope'));
  });

  it.each([
    'cookies() can only be called from a Server Component, Route Handler, or Server Action.',
    '`cookies` was called outside a request scope. Read more: https://nextjs.org/docs/messages/next-dynamic-api-wrong-context',
    '`cookies` was called outside a request scope.',
  ])('still creates the service-role client after "%s"', async (message) => {
    vi.mocked(cookies).mockRejectedValue(new Error(message));

    await expect(createAdminClient()).resolves.toBeDefined();
    await expect(createClient()).rejects.toThrow(message);
  });

  it('keeps every other cookies() failure, such as a prerender bailout', async () => {
    vi.mocked(cookies).mockRejectedValue(
      new Error('Route used `cookies` during prerendering.')
    );

    await expect(createAdminClient()).rejects.toThrow('during prerendering');
  });

  it.each([
    'Route /dashboard used `cookies()` inside "use cache". Accessing Dynamic data sources inside a cache scope is not supported.',
    'Route /api/x: `cookies` was called outside a request scope.',
    'cookies() can only be called from a Server Component, Route Handler, or Server Action. Wrapped by a dynamic usage bailout',
  ])(
    'rethrows a cookies() failure that only quotes the no-scope words: "%s"',
    async (message) => {
      vi.mocked(cookies).mockRejectedValue(new Error(message));

      await expect(createAdminClient()).rejects.toThrow(message);
    }
  );

  it('rethrows a non-Error throw even when it carries the no-scope text', async () => {
    const thrown =
      'cookies() can only be called from a Server Component, Route Handler, or Server Action.';
    vi.mocked(cookies).mockRejectedValue(thrown);

    await expect(createAdminClient()).rejects.toBe(thrown);
  });
});

describe('service-role client credential isolation', () => {
  const hostileHeaders = new Headers({
    authorization: 'Bearer victim-access-token',
    cookie:
      'sb-test-auth-token=victim-session; ttr_app_session=victim; ttr_app_logout=1',
    host: 'evil.example',
    'x-forwarded-host': 'evil.example',
    'x-forwarded-proto': 'http',
  });

  beforeEach(() => {
    vi.mocked(createServerClient)
      .mockReset()
      .mockReturnValue({} as never);
    vi.mocked(headers)
      .mockReset()
      .mockResolvedValue(hostileHeaders as never);
  });

  function adminClientOptions() {
    expect(createServerClient).toHaveBeenCalledTimes(1);
    const [url, key, options] = vi.mocked(createServerClient).mock.calls[0]!;
    expect(url).toBe('https://test.supabase.co');
    expect(key).toBe('test-secret-key');
    expect(options).not.toHaveProperty('global');
    return options as unknown as {
      cookies: {
        getAll(): unknown[];
        setAll(cookies: { name: string; value: string }[]): void;
      };
    };
  }

  it('attaches no user session inside a request scope', async () => {
    const store = {
      getAll: vi.fn(() => [
        { name: 'sb-test-auth-token', value: 'victim-session' },
      ]),
      set: vi.fn(),
    };
    vi.mocked(cookies).mockResolvedValue(store as never);

    await createAdminClient();
    const options = adminClientOptions();

    expect(options.cookies.getAll()).toEqual([]);
    options.cookies.setAll([{ name: 'sb-test-auth-token', value: 'x' }]);
    expect(store.getAll).not.toHaveBeenCalled();
    expect(store.set).not.toHaveBeenCalled();
    expect(headers).not.toHaveBeenCalled();
  });

  it('attaches no user session outside a request scope', async () => {
    vi.mocked(cookies).mockRejectedValue(
      new Error(
        'cookies() can only be called from a Server Component, Route Handler, or Server Action.'
      )
    );

    await createAdminClient();

    expect(adminClientOptions().cookies.getAll()).toEqual([]);
    expect(headers).not.toHaveBeenCalled();
  });
});
