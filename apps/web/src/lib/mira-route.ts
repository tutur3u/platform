import { PERSONAL_WORKSPACE_SLUG } from '@tuturuuu/utils/constants';
import { NextRequest, NextResponse } from 'next/server';
import { supportedLocales } from '../i18n/routing';

/**
 * Mira's public address on Web. `tuturuuu.com/mira` renders the personal
 * workspace home (the Mira assistant) while the address bar keeps `/mira`.
 */
export const MIRA_PATH = '/mira';

/** Rewise is now Mira; its former apex path family redirects to Mira. */
const LEGACY_REWISE_SEGMENT = 'rewise';

const MIRA_BUILD_INFO_PATH = `${MIRA_PATH}/api/build-info`;

/** True for unlocalized `GET`/`HEAD /mira/api/build-info`. */
export function isMiraBuildInfoRequest(req: NextRequest): boolean {
  return (
    req.nextUrl.pathname === MIRA_BUILD_INFO_PATH &&
    (req.method === 'GET' || req.method === 'HEAD')
  );
}

/**
 * Rewrites `/mira/api/build-info` in-place to Web's `/api/build-info` probe
 * (kept in every Web Worker family via `PROBE_ENTRIES`) without ambient auth.
 */
export function rewriteMiraBuildInfoRequest(req: NextRequest): NextResponse {
  const headers = new Headers(req.headers);
  headers.delete('cookie');
  headers.delete('authorization');
  return NextResponse.rewrite(new URL('/api/build-info', req.url), {
    request: { headers },
  });
}

function splitLocale(pathname: string) {
  const segments = pathname.split('/').filter(Boolean);
  const first = segments[0] ?? '';
  const hasLocale = (supportedLocales as readonly string[]).includes(first);
  return {
    locale: hasLocale ? first : null,
    segments: hasLocale ? segments.slice(1) : segments,
  };
}

/** True for `/mira` and `/{locale}/mira` (a trailing slash is allowed). */
export function isMiraPath(pathname: string): boolean {
  const { segments } = splitLocale(pathname);
  return segments.length === 1 && segments[0] === MIRA_PATH.slice(1);
}

/**
 * The request Web serves for the unprefixed `/mira`: the same URL on the
 * personal workspace slug, so the locale middleware rewrites it in place to
 * `/{locale}/personal`. Returns null for any other path, including
 * `/{locale}/mira`, which the locale middleware first canonicalizes to `/mira`
 * with the locale cookie (a prefixed `/personal` would canonicalize to
 * `/personal` and leave the Mira address).
 */
export function miraPersonalRequest(req: NextRequest): NextRequest | null {
  if (!isMiraPath(req.nextUrl.pathname)) return null;
  if (splitLocale(req.nextUrl.pathname).locale) return null;
  const url = req.nextUrl.clone();
  url.pathname = `/${PERSONAL_WORKSPACE_SLUG}`;
  // Pass the serialized string URL: vinext's NextRequest only preserves the
  // origin/path for `string` or `URL` inputs, not `NextURL` instances.
  return new NextRequest(url.href, {
    headers: req.headers,
    method: req.method,
  });
}

/**
 * `/rewise`, `/{locale}/rewise` and their subtrees answer a permanent redirect
 * to `/mira`, keeping the locale prefix. Rewise conversation paths have no
 * one-to-one Mira equivalent, so every legacy path lands on Mira's home.
 */
export function legacyRewiseRedirect(req: NextRequest): NextResponse | null {
  const { locale, segments } = splitLocale(req.nextUrl.pathname);
  if (segments[0] !== LEGACY_REWISE_SEGMENT) return null;
  const target = new URL(
    locale ? `/${locale}${MIRA_PATH}` : MIRA_PATH,
    req.nextUrl
  );
  return NextResponse.redirect(target, 308);
}
