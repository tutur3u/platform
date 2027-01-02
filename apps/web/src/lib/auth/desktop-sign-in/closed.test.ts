import { NextRequest } from 'next/server';
import { expect, it, vi } from 'vitest';
import { POST as approve } from '@/app/api/v1/auth/desktop-sign-in/approve/route';
import { POST as exchange } from '@/app/api/v1/auth/desktop-sign-in/exchange/route';
import { POST as start } from '@/app/api/v1/auth/desktop-sign-in/start/route';
import { GET as ways } from '@/app/api/v1/auth/desktop-sign-in/ways/route';
import { GET as page } from '@/app/native-integrity/desktop-sign-in/route';
import { DESKTOP_APPROVE_PATH, DESKTOP_SIGN_IN_ORIGIN } from './config';
import { isDesktopSignInOpen } from './offer';
import { DESKTOP_SIGN_IN_PATH } from './page-headers';

const unexpected = vi.hoisted(() => vi.fn());
vi.mock('./start', () => ({ startDesktopSignIn: unexpected }));
vi.mock('./approve', () => ({ approveDesktopSignIn: unexpected }));
vi.mock('./exchange', () => ({ exchangeDesktopSignIn: unexpected }));
vi.mock('./browser-session', () => ({ readBrowserSignIn: unexpected }));
vi.mock('./attempt', async (original) => ({
  ...(await original<typeof import('./attempt')>()),
  readAttempt: unexpected,
}));

it('keeps the page, approval and exchange closed without touching sessions', async () => {
  expect(await isDesktopSignInOpen()).toBe(false);
  const requests = [
    start(
      new NextRequest(
        DESKTOP_SIGN_IN_ORIGIN + '/api/v1/auth/desktop-sign-in/start',
        { method: 'POST' }
      )
    ),
    ways(
      new NextRequest(
        DESKTOP_SIGN_IN_ORIGIN +
          '/api/v1/auth/desktop-sign-in/ways?channel=dev&version=1'
      )
    ),
    page(new NextRequest(DESKTOP_SIGN_IN_ORIGIN + DESKTOP_SIGN_IN_PATH)),
    approve(
      new NextRequest(DESKTOP_SIGN_IN_ORIGIN + DESKTOP_APPROVE_PATH, {
        method: 'POST',
      })
    ),
    exchange(
      new NextRequest(
        DESKTOP_SIGN_IN_ORIGIN + '/api/v1/auth/desktop-sign-in/exchange',
        { method: 'POST' }
      )
    ),
  ];
  for (const response of await Promise.all(requests)) {
    expect(response.status).toBe(404);
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(response.headers.has('set-cookie')).toBe(false);
    expect(response.headers.has('location')).toBe(false);
  }
  expect(unexpected).not.toHaveBeenCalled();
});
