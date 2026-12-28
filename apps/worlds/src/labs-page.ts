import {
  hasAppLogoutFence,
  APP_SESSION_COOKIE_NAME,
  SUPABASE_AUTH_COOKIE_PATTERN,
  WEB_APP_SESSION_COOKIE_NAME,
} from '@tuturuuu/auth/app-session-core';
import { getWorldsMessages } from './i18n/messages.ts';
import { WORLDS_APEX_ORIGIN } from './mount.ts';

const sessionNames = new Set<string>([
  '__Host-ttr_session',
  'tuturuuu_ended_sessions',
  APP_SESSION_COOKIE_NAME,
  WEB_APP_SESSION_COOKIE_NAME,
]);

/** Use the same Web identity as a browser request to the apex API. */
function webCookies(request: Request) {
  return (request.headers.get('cookie') ?? '')
    .split(';')
    .map((part) => part.trim())
    .filter((part) => {
      const boundary = part.indexOf('=');
      if (boundary < 1) return false;
      const name = part.slice(0, boundary);
      return (
        sessionNames.has(name) ||
        SUPABASE_AUTH_COOKIE_PATTERN.test(
          name.replace(/^__(?:Host|Secure)-/u, '')
        )
      );
    })
    .join('; ');
}

/** Route aliases through the same gate. Only canonical paths can render. */
export function isLabsPagePath(pathname: string) {
  try {
    return /^\/+worlds\/+labs(?:\/|$)/iu.test(decodeURIComponent(pathname));
  } catch {
    return /^\/+worlds\/+labs(?:\/|$)/iu.test(pathname);
  }
}

export async function serveLabsPage(
  request: Request,
  render: () => Promise<Response> | Response,
  check: (request: Request) => Promise<Response> = fetch
) {
  const url = new URL(request.url);
  const headers = { 'Cache-Control': 'private, no-store' };
  const copy = getWorldsMessages(
    url.searchParams.get('lang') === 'vi' ? 'vi' : 'en'
  ).labs.surface;
  const deny = (status: number, message?: string) =>
    new Response(request.method === 'HEAD' ? null : message, {
      status,
      headers,
    });

  if (
    url.origin !== WORLDS_APEX_ORIGIN ||
    !/^\/worlds\/labs\/?$/u.test(url.pathname)
  )
    return deny(404);
  if (request.method !== 'GET' && request.method !== 'HEAD') return deny(405);
  const cookie = webCookies(request);
  if (hasAppLogoutFence(request) || !cookie) return deny(401, copy.signInTitle);

  // One bounded role lookup, no redirects, retries or shared cache.
  try {
    const response = await check(
      new Request(
        new URL('/api/v1/hive/access-requests/me', WORLDS_APEX_ORIGIN),
        {
          headers: { cookie },
          redirect: 'manual',
          signal: AbortSignal.timeout(8000),
          cache: 'no-store',
        }
      )
    );
    if (response.redirected) return deny(503, copy.unavailableTitle);
    if (response.status === 401) return deny(401, copy.signInTitle);
    if (response.status === 403)
      return deny(403, copy.accessRequiredDescription);
    if (response.status !== 200) return deny(503, copy.unavailableTitle);
    const result: unknown = await response.json();
    if (
      !result ||
      typeof result !== 'object' ||
      !('isAdmin' in result) ||
      result.isAdmin !== true
    )
      return deny(403, copy.accessRequiredDescription);
  } catch {
    return deny(503, copy.unavailableTitle);
  }
  const page = await render();
  const response = new Response(page.body, page);
  response.headers.set('Cache-Control', headers['Cache-Control']);
  return response;
}
