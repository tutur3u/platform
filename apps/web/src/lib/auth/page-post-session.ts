import { toAccessOnlyCookies } from '@tuturuuu/supabase/next/access-only-session';
import { NextRequest, NextResponse } from 'next/server';
import { getRuntimePublicEnvValue } from '../web-app-origin';

const OVERRIDES = 'x-middleware-override-headers';
const FORWARDED = 'x-middleware-request-';

/** The headers the page gets: the proxy's own list, else the request's. */
function forwardedHeaders(request: NextRequest, response: NextResponse) {
  const names = response.headers.get(OVERRIDES);
  if (!names) return new Headers(request.headers);
  const headers = new Headers();
  for (const name of names.split(',').map((part) => part.trim())) {
    const value = name && response.headers.get(`${FORWARDED}${name}`);
    if (value) headers.set(name, value);
  }
  return headers;
}

/**
 * Gives a form or action sent to a page the session without its refresh token.
 * Its body can take longer than the proxy's check looks ahead, and the action
 * must still act for the account that was checked. API routes look at the
 * session again after the body instead, because some of them save it.
 */
export function withholdPagePostRenewal(
  request: NextRequest,
  response: NextResponse
): NextResponse {
  const url = getRuntimePublicEnvValue('SUPABASE_URL');
  if (
    !url ||
    ['GET', 'HEAD', 'OPTIONS'].includes(request.method) ||
    request.nextUrl.pathname.startsWith('/api') ||
    !(
      response.headers.has('x-middleware-next') ||
      response.headers.has('x-middleware-rewrite')
    )
  )
    return response;

  const headers = forwardedHeaders(request, response);
  const { cookies } = new NextRequest(request.url, {
    headers: { cookie: headers.get('cookie') ?? '' },
  });
  const withheld = toAccessOnlyCookies(cookies.getAll(), url);
  if (!withheld) return response;

  headers.set(
    'cookie',
    withheld
      .map(({ name, value }) => `${name}=${encodeURIComponent(value)}`)
      .join('; ')
  );
  const forwarded = NextResponse.next({ request: { headers } }).headers;
  for (const [name, value] of forwarded)
    if (name === OVERRIDES || name.startsWith(FORWARDED))
      response.headers.set(name, value);
  return response;
}
