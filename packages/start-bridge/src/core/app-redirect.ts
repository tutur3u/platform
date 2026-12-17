const LOCALES: ReadonlySet<string> = new Set(['en', 'vi']);

/** App-relative prefixes that programs call. A redirect there is an error. */
const MACHINE_PREFIXES = [
  '/api',
  '/_serverFn',
  '/_next',
  '/.well-known',
  '/assets',
  '/monitoring',
];

const VERIFY_TOKEN = '/verify-token';

function inPrefix(pathname: string, prefix: string) {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

/**
 * The app-relative path a request means, whatever its spelling: percent
 * escapes decoded once, repeated slashes collapsed, locale split off.
 */
function readAppPath(pathname: string) {
  let decoded = pathname;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    // A malformed escape cannot name a machine path; read it as sent.
  }
  const segments = decoded.split('/').filter(Boolean);
  const localized = LOCALES.has(segments[0] ?? '');
  return {
    localized,
    path: `/${segments.slice(localized ? 1 : 0).join('/')}`,
  };
}

function isRedirect(response: Response) {
  return (
    response.status >= 300 &&
    response.status < 400 &&
    response.headers.has('location')
  );
}

function refuse(redirect: Response, status: 401 | 404 | 405) {
  const headers = new Headers({
    'cache-control': 'private, no-store',
    'content-type': 'application/json; charset=utf-8',
  });
  if (status === 405) headers.set('allow', 'GET, HEAD');
  for (const cookie of redirect.headers.getSetCookie())
    headers.append('set-cookie', cookie);
  const error = {
    401: 'Unauthorized',
    404: 'Not found',
    405: 'Method not allowed',
  }[status];
  return new Response(JSON.stringify({ error }), { status, headers });
}

/**
 * Limits the redirects an app proxy may answer with (sign in, canonical
 * locale) to documents a person opens with GET or HEAD.
 *
 * A program that calls `/api` cannot follow a redirect to a login page, and a
 * 307 replays a form body at another address. Those requests get a status they
 * can act on instead: 404 for a machine path under a locale, 405 for a write to
 * a localized page, 401 for anything that would have been sent to sign in. A
 * 303 answer to a write is the app's own "done, now open this page" and stays.
 *
 * `pathname` is app-relative, without the mount base.
 */
export function refuseMachineRedirect<T extends Response>(
  request: { method: string },
  pathname: string,
  response: T
): T | Response {
  if (!isRedirect(response)) return response;
  const { localized, path } = readAppPath(pathname);
  if (MACHINE_PREFIXES.some((prefix) => inPrefix(path, prefix)))
    return refuse(response, localized ? 404 : 401);
  if (request.method === 'GET' || request.method === 'HEAD') return response;
  if (response.status === 303) return response;
  return refuse(response, localized ? 405 : 401);
}

/**
 * The unlocalized address of a token handoff that a proxy answered by only
 * removing the locale, or null. The handoff then runs on the first request
 * instead of sending its one-use token through another redirect.
 */
export function localizedTokenHandoff(
  request: { method: string; url: string },
  pathname: string,
  response: Response
): URL | null {
  if (request.method !== 'GET' || !isRedirect(response)) return null;
  const { localized, path } = readAppPath(pathname);
  if (!localized || path !== VERIFY_TOKEN) return null;
  const current = new URL(request.url);
  let target: URL;
  try {
    target = new URL(response.headers.get('location') ?? '', current);
  } catch {
    return null;
  }
  return target.origin === current.origin &&
    target.search === current.search &&
    target.pathname.endsWith(VERIFY_TOKEN) &&
    target.pathname.length < current.pathname.length
    ? target
    : null;
}
