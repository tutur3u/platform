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
});
