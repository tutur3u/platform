// @vitest-environment node
import { NextRequest } from 'next/server';
import { expect, it, vi } from 'vitest';

vi.mock('@tuturuuu/auth/proxy', () => ({
  consumeMountedSharedSession: vi.fn(),
  resolveMountedSharedSession: async () => ({
    ok: false,
    error: 'MFA required',
  }),
}));

import { mountedFinanceAuth } from './mounted-auth';

it('asks for the authenticator code on the Web session', async () => {
  const response = await mountedFinanceAuth(
    new NextRequest('https://tuturuuu.com/finance/personal/wallets?tab=1', {
      nextConfig: { basePath: '/finance' },
    })
  );
  expect(response.status).toBe(307);
  const login = new URL(response.headers.get('location') ?? '');
  expect(`${login.origin}${login.pathname}`).toBe('https://tuturuuu.com/login');
  expect(login.searchParams.get('mfa')).toBe('totp');
  const back = new URL(login.searchParams.get('returnUrl') ?? '');
  expect(back.pathname).toBe('/finance/verify-token');
  expect(back.searchParams.get('nextUrl')).toBe('/personal/wallets?tab=1');
});
