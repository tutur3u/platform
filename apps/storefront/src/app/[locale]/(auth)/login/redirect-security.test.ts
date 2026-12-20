import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  defaultParseSearch,
  defaultStringifySearch,
} from '@tanstack/react-router';
import { searchParamsRecord } from '@tuturuuu/start-bridge/start/page-render';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  defineLoginRedirectTests,
  loginRedirectMocks,
  normalizeAuthRedirectPath,
} from '../../../../../../../packages/auth/src/proxy/login-redirect-test-fixture';

// Register app dependencies from this workspace, as package resolution is relative.
vi.mock('@tuturuuu/auth/proxy', () => ({ normalizeAuthRedirectPath }));
vi.mock('@tuturuuu/auth/app-session', () => ({
  hasSupportedSupabaseAuthCookie: () => false,
  hasWebAppSessionTokenFromRequest: loginRedirectMocks.webSession,
}));
vi.mock('@tuturuuu/satellite/auth', async () => {
  const { isRefreshRequested } =
    await import('@tuturuuu/satellite/auth-request');
  return {
    getSatelliteAppSession: loginRedirectMocks.session,
    isRefreshRequested,
  };
});
vi.mock('@tuturuuu/start-bridge/next/headers', () => ({
  headers: loginRedirectMocks.headers,
}));
vi.mock('@tuturuuu/start-bridge/next/navigation', () => ({
  redirect: loginRedirectMocks.redirect,
}));
vi.mock('@/constants/common', () => ({
  BASE_URL: loginRedirectMocks.origin,
  WEB_APP_URL: 'https://web.example.test',
  TTR_URL: 'https://web.example.test',
}));

defineLoginRedirectTests({
  app: 'storefront',
  fallback: '/demo',
  load: () => import('./page'),
});

describe('storefront login refresh parameter parity', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    loginRedirectMocks.origin = 'https://storefront.example.test';
    loginRedirectMocks.headers.mockResolvedValue(new Headers());
    loginRedirectMocks.session.mockResolvedValue({ sub: 'fixture-user' });
    loginRedirectMocks.webSession.mockReturnValue(true);
  });

  async function runLogin(
    params: Record<string, string | string[] | undefined>
  ): Promise<string> {
    loginRedirectMocks.redirect.mockClear();
    const { default: LoginPage } = await import('./page');
    await expect(
      LoginPage({ searchParams: Promise.resolve(params) })
    ).rejects.toThrow(/^fixture-redirect:/u);
    const target = loginRedirectMocks.redirect.mock.calls.at(-1)?.[0];
    if (!target) throw new Error('Missing login redirect');
    return target;
  }

  function directParams(query: string) {
    return searchParamsRecord(new URLSearchParams(query));
  }

  function routerNormalizedParams(query: string) {
    const normalized = defaultStringifySearch(defaultParseSearch(query));
    return searchParamsRecord(new URLSearchParams(normalized));
  }

  it.each([
    '?refresh=1',
    '?refresh=1.0',
    '?refresh=1.00',
    '?refresh=1e0',
    '?refresh=%31',
    '?refresh=0.1e1',
    '?refresh=%201%20',
    '?refresh=+1',
  ])(
    'triggers central refresh identically on direct SSR and router-normalized %s',
    async (query) => {
      const ssrTarget = await runLogin(directParams(query));
      const clientTarget = await runLogin(routerNormalizedParams(query));

      expect(ssrTarget).toBe(clientTarget);
      const url = new URL(ssrTarget);
      expect(url.origin).toBe('https://web.example.test');
      expect(url.pathname).toBe('/login');
      const returnUrl = new URL(url.searchParams.get('returnUrl') ?? '');
      expect(returnUrl.origin).toBe('https://storefront.example.test');
      expect(returnUrl.pathname).toBe('/verify-token');
      expect(returnUrl.searchParams.get('nextUrl')).toBe('/demo');
    }
  );

  it.each([
    '',
    '?refresh=0',
    '?refresh=',
    '?refresh',
    '?refresh=true',
    '?refresh=01',
    '?refresh=%2B1',
    '?refresh=0x1',
    '?refresh=1.1',
    '?refresh=-1',
    '?refresh=%221%22',
    '?refresh=1&refresh=1',
    '?refresh=1&refresh=0',
  ])(
    'skips central refresh identically on direct SSR and router-normalized %s',
    async (query) => {
      const ssrTarget = await runLogin(directParams(query));
      const clientTarget = await runLogin(routerNormalizedParams(query));

      expect(ssrTarget).toBe('/demo');
      expect(clientTarget).toBe('/demo');
    }
  );

  it('preserves validated next destination when refresh=1.0 triggers central refresh', async () => {
    const ssrTarget = await runLogin(
      directParams('?refresh=1.0&next=%2Fdemo%3Fview%3Dgrid')
    );
    const clientTarget = await runLogin(
      routerNormalizedParams('?refresh=1.0&next=%2Fdemo%3Fview%3Dgrid')
    );

    expect(ssrTarget).toBe(clientTarget);
    const returnUrl = new URL(
      new URL(ssrTarget).searchParams.get('returnUrl') ?? ''
    );
    expect(returnUrl.searchParams.get('nextUrl')).toBe('/demo?view=grid');
  });

  it('uses isRefreshRequested instead of literal params.refresh string comparison', () => {
    const source = readFileSync(
      join(process.cwd(), 'src/app/[locale]/(auth)/login/page.tsx'),
      'utf8'
    );
    expect(source).toContain('isRefreshRequested(params.refresh)');
    expect(source).not.toMatch(/params\.refresh\s*===?\s*['"]1['"]/u);
  });
});
