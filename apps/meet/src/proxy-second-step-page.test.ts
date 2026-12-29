// @vitest-environment node
import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';

const refresh = vi.hoisted(() => vi.fn());
vi.mock('@tuturuuu/auth/app-session', async (original) => ({
  ...(await original<typeof import('@tuturuuu/auth/app-session')>()),
  hasSupportedSupabaseAuthCookie: () => true,
}));
vi.mock('@tuturuuu/auth/proxy', async (original) => ({
  ...(await original<typeof import('@tuturuuu/auth/proxy')>()),
  consumeVerifyTokenRequest: async () => null,
  refreshAppSessionForRequest: refresh,
}));
vi.mock('next-intl/middleware', () => ({
  default: () => () => NextResponse.next(),
}));
vi.mock('next-intl/navigation', () => ({ createNavigation: () => ({}) }));

import { proxy } from './proxy';

const load = (path: string, mode = 'navigate') =>
  proxy(
    new NextRequest(`https://tuturuuu.com/meet${path}`, {
      headers: { 'sec-fetch-mode': mode },
      nextConfig: { basePath: '/meet' },
    })
  );

beforeEach(() => {
  refresh.mockReset().mockResolvedValue({ ok: false, error: 'MFA required' });
});

it.each([
  ['/personal/meetings?tab=1', '/personal/meetings?tab=1'],
  ['/login?next=%2Fpersonal%2Fmeetings', '/personal/meetings'],
  ['/vi/login?nextUrl=%2Fpersonal', '/personal'],
  ['/login?next=https%3A%2F%2Fexample.com%2Fpersonal', '/'],
])('sends a page load of %s to the second step', async (path, next) => {
  const response = await load(path);
  expect(response.status).toBe(307);
  const login = new URL(response.headers.get('location') ?? '');
  expect(`${login.origin}${login.pathname}`).toBe('https://tuturuuu.com/login');
  expect(login.searchParams.get('mfa')).toBe('totp');
  const back = new URL(login.searchParams.get('returnUrl') ?? '');
  expect(`${back.origin}${back.pathname}`).toBe(
    'https://tuturuuu.com/meet/verify-token'
  );
  expect(back.searchParams.get('nextUrl')).toBe(next);
});

it('keeps the JSON answer for a request from a script', async () => {
  const response = await load('/personal/meetings', 'cors');
  expect(response.status).toBe(403);
  expect(await response.json()).toMatchObject({ code: 'MFA_REQUIRED' });
});
