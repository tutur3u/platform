import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { shouldPreserveSupabaseAuthCookie } from '../app-session';

export function getSetCookieHeaders(headers: Headers) {
  const setCookies =
    'getSetCookie' in headers && typeof headers.getSetCookie === 'function'
      ? headers.getSetCookie()
      : [];

  if (setCookies?.length) {
    return setCookies;
  }

  const singleHeader = headers.get('set-cookie');
  return singleHeader ? splitCombinedSetCookieHeader(singleHeader) : [];
}

function splitCombinedSetCookieHeader(header: string) {
  return header
    .split(/,\s*(?=[A-Za-z0-9!#$%&'*+\-.^_`|~]+=)/u)
    .map((setCookie) => setCookie.trim())
    .filter(Boolean);
}

function parseCookieHeader(cookieHeader: string | null) {
  const cookies = new Map<string, string>();

  if (!cookieHeader) {
    return cookies;
  }

  for (const part of cookieHeader.split(';')) {
    const [rawName, ...rawValueParts] = part.trim().split('=');

    if (rawName) {
      cookies.set(rawName, rawValueParts.join('='));
    }
  }
  return cookies;
}

/**
 * Applies `Set-Cookie` headers to a request `Cookie` header. A request cookie
 * does not say which domain it came from, so `isSharedCookie` names the cookies
 * the browser holds for the shared domain: a host-only deletion, which cannot
 * reach them, leaves their value in place.
 */
export function updateCookieHeaderFromSetCookies(
  cookieHeader: string | null,
  setCookieHeaders: string[],
  isSharedCookie: (name: string) => boolean = () => false
) {
  const cookies = parseCookieHeader(cookieHeader);

  for (const setCookie of setCookieHeaders) {
    const [cookiePair, ...attributes] = setCookie.split(';');
    const [rawName, ...rawValueParts] = cookiePair?.trim().split('=') ?? [];

    if (!rawName) {
      continue;
    }

    const maxAgeAttribute = attributes.find((attribute) =>
      attribute.trim().toLowerCase().startsWith('max-age=')
    );
    const maxAge = maxAgeAttribute
      ? Number.parseInt(maxAgeAttribute.split('=')[1] ?? '', 10)
      : null;

    if (maxAge === 0 || rawValueParts.length === 0) {
      const hostOnly = !attributes.some((attribute) =>
        /^\s*domain=\s*\S/iu.test(attribute)
      );
      if (!hostOnly || !isSharedCookie(rawName)) cookies.delete(rawName);
      continue;
    }

    cookies.set(rawName, rawValueParts.join('='));
  }
  return [...cookies.entries()]
    .map(([name, value]) => `${name}=${value}`)
    .join('; ');
}

export function getRequestHeadersWithResponseCookies(
  req: NextRequest,
  response: NextResponse
) {
  const headers = new Headers(req.headers);
  const overrideHeaders = response.headers
    .get('x-middleware-override-headers')
    ?.split(',')
    .map((header) => header.trim())
    .filter(Boolean);

  for (const header of overrideHeaders ?? []) {
    const overrideValue = response.headers.get(
      `x-middleware-request-${header}`
    );

    if (overrideValue === null) {
      headers.delete(header);
    } else {
      headers.set(header, overrideValue);
    }
  }

  const setCookieHeaders = getSetCookieHeaders(response.headers);

  if (setCookieHeaders.length === 0) {
    return headers;
  }

  const nextCookieHeader = updateCookieHeaderFromSetCookies(
    headers.get('cookie'),
    setCookieHeaders,
    (name) => shouldPreserveSupabaseAuthCookie(req, name)
  );

  if (nextCookieHeader) {
    headers.set('cookie', nextCookieHeader);
  } else {
    headers.delete('cookie');
  }
  return headers;
}

export function copySetCookieHeaders(
  setCookieHeaders: string[],
  response: NextResponse
) {
  for (const setCookie of setCookieHeaders) {
    response.headers.append('set-cookie', setCookie);
  }
}

/** Puts `first` in front of the cookies `response` already sends. A browser
 * applies them in order, so a session written by `response` always wins. */
export function prependSetCookies(first: string[], response: NextResponse) {
  const own = response.headers.getSetCookie();
  response.headers.delete('set-cookie');
  copySetCookieHeaders([...first, ...own], response);
  return response;
}

export function createNextResponseWithRequestHeaders(headers?: Headers) {
  return headers
    ? NextResponse.next({
        request: {
          headers,
        },
      })
    : NextResponse.next();
}

/**
 * Copies all cookies from one NextResponse onto another.
 * Use this to preserve auth cookies set by `updateSession` when the
 * final response is a fresh object (e.g. from locale middleware or a redirect).
 */
export function propagateAuthCookies(
  source: NextResponse,
  target: NextResponse
): void {
  const setCookieHeaders = getSetCookieHeaders(source.headers);

  if (setCookieHeaders.length > 0) {
    copySetCookieHeaders(setCookieHeaders, target);
    return;
  }

  for (const cookie of source.cookies.getAll()) {
    target.cookies.set(cookie);
  }
}
