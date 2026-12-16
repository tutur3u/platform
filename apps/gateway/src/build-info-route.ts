import routes from './build-info-routes.json';
import { HOP_HEADER } from './forwarding-headers';

/**
 * Exact build-info paths the gateway serves from an app Worker that has no
 * mount, keyed by path and naming the `BUILD_INFO_<APP>` service binding.
 * Only the exact path matches: a trailing slash, a nested segment or any
 * other path under the app stays on Web. `build-info-routes.json` is the
 * table the binding guard reads.
 */
export const BUILD_INFO_ROUTES: Readonly<Record<string, string>> =
  Object.freeze({ ...routes });

// Request.url can still contain spelling that the URL parser removes.
const RAW_PATH = /^https?:\/\/[^/?#\\]+(\/[^?#]*)?(?=[?#]|$)/iu;
const JSON_TYPE = /^application\/json(?:\s*;\s*charset=utf-8)?$/iu;

interface Fetcher {
  fetch(request: Request): Promise<Response>;
}

function isFetcher(value: unknown): value is Fetcher {
  return (
    typeof value === 'object' &&
    value !== null &&
    'fetch' in value &&
    typeof value.fetch === 'function'
  );
}

/** Headers of every build-info answer; nothing from the Worker passes. */
function answerHeaders(contentType: string, extra: HeadersInit = {}) {
  const headers = new Headers(extra);
  headers.set('Cache-Control', 'no-store');
  headers.set('Content-Type', contentType);
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('x-gateway-cache', 'BUILD-INFO');
  return headers;
}

function plain(
  method: string,
  status: number,
  body: string,
  extra: HeadersInit = {}
) {
  return new Response(method === 'HEAD' ? null : body, {
    status,
    headers: answerHeaders('text/plain', extra),
  });
}

/**
 * The response for an exact build-info route on the public host, or null for
 * any other request and for a path an app mount already claims.
 *
 * Only GET and HEAD reach the app Worker, as a fresh request with the exact
 * path, no query, `Accept` and the gateway hop marker, so no cookie,
 * credential or client header leaves the gateway. Only a `200` JSON answer
 * passes, with its body and content type alone, `no-store` and `nosniff`; a
 * `404` stays a `404`. A missing binding, a failed fetch or any other answer
 * is a `502`, never a Web fallback or a redirect.
 */
export async function buildInfoRouteResponse(
  request: Request,
  env: Readonly<Record<string, unknown>>,
  isMounted: (request: Request) => boolean
): Promise<Response | null> {
  const url = new URL(request.url);
  if (typeof env.PUBLIC_HOST !== 'string' || url.host !== env.PUBLIC_HOST)
    return null;
  if (!Object.hasOwn(BUILD_INFO_ROUTES, url.pathname)) return null;
  if (
    RAW_PATH.exec(request.url)?.[1] !== url.pathname ||
    url.username ||
    url.password
  )
    return null;
  if (isMounted(request)) return null;
  const { method } = request;
  if (method !== 'GET' && method !== 'HEAD')
    return plain(method, 405, 'method not allowed', { Allow: 'GET, HEAD' });
  const binding = env[BUILD_INFO_ROUTES[url.pathname] as string];
  if (!isFetcher(binding))
    return plain(method, 502, 'gateway build-info unavailable');
  const headers = new Headers({ [HOP_HEADER]: '1' });
  const accept = request.headers.get('accept');
  if (accept) headers.set('accept', accept);
  let response: Response;
  try {
    response = await binding.fetch(
      new Request(`${url.origin}${url.pathname}`, {
        method,
        headers,
        redirect: 'manual',
      })
    );
  } catch {
    return plain(method, 502, 'gateway build-info unreachable');
  }
  const contentType = response.headers.get('content-type')?.trim() ?? '';
  if (response.status !== 200 || !JSON_TYPE.test(contentType)) {
    await response.body?.cancel();
    return response.status === 404
      ? plain(method, 404, 'build-info not found')
      : plain(method, 502, 'gateway build-info invalid');
  }
  if (method === 'HEAD') await response.body?.cancel();
  return new Response(method === 'HEAD' ? null : response.body, {
    status: 200,
    headers: answerHeaders(contentType),
  });
}
