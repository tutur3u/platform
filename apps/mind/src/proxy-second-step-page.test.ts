// @vitest-environment node
import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';

const refresh = vi.hoisted(() => vi.fn());
vi.mock('@tuturuuu/auth/proxy', async (original) => ({
  ...(await original<typeof import('@tuturuuu/auth/proxy')>()),
  consumeVerifyTokenRequest: async () => null,
  refreshAppSessionForRequest: refresh,
}));
vi.mock('next-intl/middleware', () => ({
  default: () => () => NextResponse.next(),
}));
vi.mock('next-intl/navigation', () => ({ createNavigation: () => ({}) }));

import { BASE_URL, WEB_APP_URL } from './constants/common';
import { proxy } from './proxy';

const page = (mode: string) =>
  new NextRequest(new URL('/dashboard/details?tab=1', BASE_URL), {
    headers: { 'sec-fetch-mode': mode },
  });

beforeEach(() => {
  const renewed = NextResponse.next();
  renewed.cookies.set('sb-project-auth-token', 'renewed');
  refresh.mockReset().mockResolvedValue({
    ok: false,
    error: 'MFA required',
    response: renewed,
  });
});

it('sends a page load to the second step and back to the page', async () => {
  const response = await proxy(page('navigate'));
  expect(response.status).toBe(307);
  const login = new URL(response.headers.get('location') ?? '');
  expect(`${login.origin}${login.pathname}`).toBe(
    new URL('/login', WEB_APP_URL).href
  );
  expect(login.searchParams.get('mfa')).toBe('totp');
  const back = new URL(login.searchParams.get('returnUrl') ?? '');
  expect(back.origin).toBe(new URL(BASE_URL).origin);
  expect(back.pathname).toBe('/verify-token');
  expect(back.searchParams.get('nextUrl')).toBe('/dashboard/details?tab=1');
  expect(response.headers.getSetCookie().join()).toContain(
    'sb-project-auth-token=renewed'
  );
});

it('keeps the JSON answer for a request from a script', async () => {
  const response = await proxy(page('cors'));
  expect(response.status).toBe(403);
  expect(await response.json()).toMatchObject({ code: 'MFA_REQUIRED' });
});

it('returns to the page under tuturuuu.com/mind', async () => {
  const response = await proxy(
    new NextRequest('https://tuturuuu.com/mind/dashboard/details?tab=1', {
      headers: { 'sec-fetch-mode': 'navigate' },
      nextConfig: { basePath: '/mind' },
    })
  );
  expect(response.status).toBe(307);
  const login = new URL(response.headers.get('location') ?? '');
  expect(`${login.origin}${login.pathname}`).toBe('https://tuturuuu.com/login');
  expect(login.searchParams.get('mfa')).toBe('totp');
  const back = new URL(login.searchParams.get('returnUrl') ?? '');
  expect(`${back.origin}${back.pathname}`).toBe(
    'https://tuturuuu.com/mind/verify-token'
  );
  expect(back.searchParams.get('nextUrl')).toBe(
    '/mind/dashboard/details?tab=1'
  );
});
