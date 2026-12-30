import type { NextRequest } from 'next/server';

export const DESKTOP_CHECK = '/native-integrity/desktop-check';

export function isDesktopCheckPath(pathname: string) {
  return pathname === DESKTOP_CHECK;
}

export function acceptsDesktopCheck(request: NextRequest) {
  const { origin, pathname } = request.nextUrl;
  const source = request.headers.get('origin');
  const site = request.headers.get('sec-fetch-site');
  return (
    request.method === 'GET' &&
    isDesktopCheckPath(pathname) &&
    origin === 'https://tuturuuu.com' &&
    (source === null || source === origin) &&
    (site === null || site === 'none' || site === 'same-origin') &&
    !request.headers.has('authorization')
  );
}

export const checkHeaders = {
  'Cache-Control': 'private, no-store',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
};
