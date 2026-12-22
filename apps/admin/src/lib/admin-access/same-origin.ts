import 'server-only';

import { checkCsrf } from '@tuturuuu/auth/csrf';
import { NextResponse } from 'next/server';

/**
 * Whether a write comes from Admin's own pages. `Authorization` is left out on
 * purpose: the proxy attaches a bearer to browser requests, so it says nothing
 * about where the request started.
 */
export function isSameOriginWrite(request: Request) {
  const url = new URL(request.url);
  const headers = new Headers(request.headers);
  headers.delete('authorization');
  return checkCsrf({
    allowedOrigins: [url.origin],
    headers,
    method: request.method,
    pathname: url.pathname,
    requireOriginWithoutSessionCookie: true,
  }).ok;
}

export function crossOriginWriteResponse() {
  return NextResponse.json(
    {
      error: 'Cross-origin request rejected',
      message: 'Cross-origin request rejected',
    },
    { status: 403 }
  );
}
