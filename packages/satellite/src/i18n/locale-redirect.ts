import { NextResponse } from 'next/server';
import { supportedLocales } from './locales';

/** `path` without trailing slashes; a linear scan, as the path is request input. */
function normalize(path: string) {
  let end = path.length;
  while (end > 0 && path.charCodeAt(end - 1) === 47) end -= 1;
  return path.slice(0, end) || '/';
}

interface LocaleRequest {
  nextUrl: URL & { basePath?: string };
}

/**
 * Satellite URLs never carry a locale. When the locale middleware answers a
 * prefixed path (`/docs/en/personal`) with a redirect to the same path
 * without its locale segment, that redirect is permanent (308): the
 * unprefixed path is the canonical address in every locale, and the locale
 * itself lives in the locale cookie. The upgraded redirect is never stored
 * by shared caches. Other responses pass through unchanged.
 */
export function permanentLocaleRedirect<T extends Response>(
  request: LocaleRequest,
  response: T
): T | NextResponse {
  if (response.status !== 307 && response.status !== 302) return response;
  const location = response.headers.get('location');
  if (!location) return response;

  const current = request.nextUrl;
  let target: URL;
  try {
    target = new URL(location, current);
  } catch {
    return response;
  }
  if (
    target.origin !== current.origin ||
    target.search !== current.search ||
    target.username ||
    target.password ||
    target.hash
  )
    return response;

  const basePath = current.basePath ?? '';
  const [, first, ...rest] = current.pathname.split('/');
  if (!supportedLocales.includes(first as (typeof supportedLocales)[number]))
    return response;
  if (normalize(target.pathname) !== normalize(`${basePath}/${rest.join('/')}`))
    return response;

  const headers = new Headers(response.headers);
  headers.set('location', target.href);
  // The response may carry the locale and refreshed session cookies.
  headers.set('cache-control', 'private, no-store');
  return new NextResponse(null, { status: 308, headers });
}
