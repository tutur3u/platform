import { resolveTrustedForwardedHost } from '../forwarded-host';

function extractForwardedHeaderValue(value: string | null) {
  return (
    value
      ?.split(',')
      .map((entry) => entry.trim())
      .find(Boolean) ?? null
  );
}

/** The public URL of a request, from its trusted forwarded host or `Host`. */
export function resolveRequestUrlFromHeaders(
  headerStore: Pick<Headers, 'get'>
): string | null {
  // A client-supplied X-Forwarded-Host must not pick the auth cookie domain:
  // honour it only for a configured origin, otherwise use the request Host.
  const forwardedHost = resolveTrustedForwardedHost(
    headerStore.get('x-forwarded-host')
  );
  const host =
    forwardedHost ?? extractForwardedHeaderValue(headerStore.get('host'));

  if (!host || /[\r\n]/u.test(host)) {
    return null;
  }

  const forwardedProto =
    (forwardedHost
      ? extractForwardedHeaderValue(headerStore.get('x-forwarded-proto'))
      : null) ?? 'https';
  const protocol = forwardedProto.replace(/:$/u, '').toLowerCase();

  return `${protocol === 'http' ? 'http' : 'https'}://${host}`;
}

/**
 * The public URL that scopes a request's auth cookies. `request.url` can carry
 * an internal host behind a proxy, so it is only the fallback. It follows the
 * same rules as the server client in `server.ts`: writers of a session cookie
 * that disagree leave two cookies with one name, and the browser sends the
 * older one first.
 */
export function resolveRequestUrlFromRequest(
  request: Pick<Request, 'headers'> & Partial<Pick<Request, 'url'>>
) {
  return resolveRequestUrlFromHeaders(request.headers) ?? request.url ?? null;
}
