import {
  localizedTokenHandoff,
  refuseMachineRedirect,
} from '../core/app-redirect';
import { NextRequest } from 'next/dist/server/web/spec-extension/request';
import type { NextResponse } from 'next/dist/server/web/spec-extension/response';
import {
  type BridgeRequestContext,
  withBridgeRequest,
} from '../server/request-context';
import {
  peekVerifiedPageSession,
  VERIFIED_PAGE_SESSION,
} from '@tuturuuu/utils/verified-page-session';

export type NextProxy = (request: NextRequest) => Promise<NextResponse>;
export type BridgeDispatch = (request: NextRequest) => Promise<Response>;

function appendCookies(from: Headers, to: Headers) {
  for (const value of from.getSetCookie()) to.append('set-cookie', value);
}

/**
 * A terminal proxy response without Next's internal `x-middleware-*` protocol
 * headers (`x-middleware-set-cookie` and the like): they steer the framework,
 * never the browser, and can carry cookie values the response itself scopes
 * differently.
 */
export function withoutMiddlewareHeaders<T extends Response>(response: T): T {
  const internal = [...response.headers.keys()].filter((name) =>
    name.startsWith('x-middleware-')
  );
  if (!internal.length || response.status === 101) return response;
  for (const name of internal) {
    try {
      response.headers.delete(name);
    } catch {
      const copy = new Response(response.body, response);
      for (const header of internal) copy.headers.delete(header);
      return copy as T;
    }
  }
  return response;
}

/** The default Next middleware matcher used by the Tuturuuu satellites. */
export function defaultProxyMatches(pathname: string) {
  return (
    !/^\/(?:_next\/(?:static|image)|favicon\.ico|robots\.txt|sitemap\.xml|site\.webmanifest|monitoring)/u.test(
      pathname
    ) && !/\.(?:svg|png|jpg|jpeg|pdf|gif|webp)$/u.test(pathname)
  );
}

/** Wraps a Request for Next, carrying the app basePath as Next would. */
export function toNextRequest(
  input: Request | URL | string,
  init?: RequestInit,
  basePath = ''
) {
  return new NextRequest(input, {
    ...init,
    nextConfig: basePath ? { basePath } : undefined,
  } as ConstructorParameters<typeof NextRequest>[1]);
}

/** Plain init for the forwarded request; the body stream moves, never replays. */
export function forwardedRequestInit(
  initial: Request,
  headers: Headers
): RequestInit {
  const init: RequestInit & { duplex?: 'half' } = {
    method: initial.method,
    headers,
    body: initial.body,
    signal: initial.signal,
    redirect: initial.redirect,
  };
  if (initial.body) init.duplex = 'half';
  return init;
}

export interface ProxyBridgeOptions {
  request: Request;
  /** The app's `proxy.ts` (Next middleware) export. */
  proxy: NextProxy;
  /** Owns the forwarded request: endpoint registry, central API, Start. */
  dispatch: BridgeDispatch;
  waitUntil?: (work: Promise<unknown>) => void;
  cloudflare?: BridgeRequestContext['cloudflare'];
  observeNavigation?: BridgeRequestContext['observeNavigation'];
  locals?: BridgeRequestContext['locals'];
  /** CSP script nonce for this response. */
  nonce?: string;
  /** Middleware matcher over the app-relative pathname. */
  matches?: (pathname: string) => boolean;
  /** Next `basePath`; `nextUrl.pathname` is then app-relative. Also the
   * request context's `appBase`. */
  basePath?: string;
  /** Builds the forwarded request init (headers already merged). */
  requestInit?: (initial: Request, headers: Headers) => RequestInit;
  /**
   * Origins a middleware may rewrite to (the configured central Web API).
   * Such rewrites are fetched with manual redirects; any other external
   * rewrite still throws.
   */
  rewriteOrigins?: readonly string[];
}

const HOP_BY_HOP = [
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
];

async function fetchExternalRewrite(destination: URL, init: RequestInit) {
  const headers = new Headers(init.headers);
  for (const name of [...HOP_BY_HOP, 'host', 'content-length'])
    headers.delete(name);
  const upstream = await fetch(
    new Request(destination, {
      ...init,
      headers,
      redirect: 'manual',
    } as RequestInit)
  );
  const output = new Headers(upstream.headers);
  for (const name of HOP_BY_HOP) output.delete(name);
  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: output,
  });
}

const LOCALE_COOKIE = 'NEXT_LOCALE';
const SHARED_CACHE_HEADERS = [
  'cdn-cache-control',
  'cloudflare-cdn-cache-control',
  'surrogate-control',
];

/**
 * Keeps a response that writes a visitor's cookies out of every cache,
 * whatever caching the route asked for. The locale cookie alone is the same for
 * every visitor of a page, so it does not count.
 */
export function keepCookieWritesPrivate(headers: Headers) {
  const writesVisitorCookie = headers
    .getSetCookie()
    .some((cookie) => cookie.split('=')[0]?.trim() !== LOCALE_COOKIE);
  if (!writesVisitorCookie) return;
  for (const name of SHARED_CACHE_HEADERS) headers.delete(name);
  headers.set('cache-control', 'private, no-store');
}

/** `keepCookieWritesPrivate` for a whole response, immutable headers included. */
export function keepResponseCookiesPrivate<T extends Response>(response: T): T {
  if (response.headers.getSetCookie().length === 0) return response;
  try {
    keepCookieWritesPrivate(response.headers);
    return response;
  } catch {
    const copy = new Response(response.body, response);
    keepCookieWritesPrivate(copy.headers);
    return copy as T;
  }
}

/**
 * Runs a Next middleware (`proxy.ts`) in front of a Start request with Next's
 * protocol: terminal responses short-circuit, `x-middleware-next` continues,
 * `x-middleware-rewrite` re-targets (same origin only), and
 * `x-middleware-override-headers` replaces the forwarded request headers.
 * Cookies written by middleware and by app code during dispatch are all
 * returned in the order they were written, as in Next, so a route that signs
 * the user out clears a session the middleware renewed on the same request.
 * Other middleware response headers override the dispatched ones.
 */
export async function dispatchThroughProxy(
  options: ProxyBridgeOptions
): Promise<Response> {
  const {
    request,
    proxy,
    dispatch,
    waitUntil,
    cloudflare,
    observeNavigation,
    locals = new Map(),
    matches = defaultProxyMatches,
    basePath = '',
    requestInit = forwardedRequestInit,
    rewriteOrigins = [],
    nonce,
  } = options;
  const allowedOrigins = new Set(
    rewriteOrigins.map((origin) => new URL(origin).origin)
  );
  const initial = toNextRequest(request, undefined, basePath);
  const responseHeaders = new Headers();
  const context = {
    responseHeaders,
    waitUntil,
    cloudflare,
    observeNavigation,
    locals,
    appBase: basePath,
    nonce,
  };
  return withBridgeRequest(
    { ...context, request: initial, cookieSource: initial.headers },
    async () => {
      // Each pass answers for itself; an earlier one never vouches for it.
      locals.delete(VERIFIED_PAGE_SESSION);
      const middleware = matches(initial.nextUrl.pathname)
        ? await proxy(initial)
        : null;
      const verified = peekVerifiedPageSession(initial);
      if (verified) locals.set(VERIFIED_PAGE_SESSION, verified);
      if (
        middleware &&
        !middleware.headers.has('x-middleware-next') &&
        !middleware.headers.has('x-middleware-rewrite')
      ) {
        if (middleware.status >= 400)
          return keepResponseCookiesPrivate(
            withoutMiddlewareHeaders(middleware)
          );
        const { pathname } = initial.nextUrl;
        const handoff = localizedTokenHandoff(initial, pathname, middleware);
        if (handoff) {
          const next = new NextRequest(handoff, { headers: request.headers });
          const locale = middleware.cookies.get(LOCALE_COOKIE)?.value;
          if (locale) next.cookies.set(LOCALE_COOKIE, locale);
          const result = await dispatchThroughProxy({
            ...options,
            request: next,
          });
          const headers = new Headers(middleware.headers);
          appendCookies(responseHeaders, headers);
          appendCookies(result.headers, headers);
          const response = new Response(result.body, result);
          response.headers.delete('set-cookie');
          appendCookies(headers, response.headers);
          return keepResponseCookiesPrivate(response);
        }
        appendCookies(responseHeaders, middleware.headers);
        return keepResponseCookiesPrivate(
          withoutMiddlewareHeaders(
            refuseMachineRedirect(initial, pathname, middleware)
          )
        );
      }

      const forwarded = new Headers(initial.headers);
      const overridden = middleware?.headers.get(
        'x-middleware-override-headers'
      );
      if (overridden !== null && overridden !== undefined) {
        const names = new Set(
          overridden.split(',').map((name) => name.trim().toLowerCase())
        );
        for (const name of [...forwarded.keys()])
          if (!names.has(name)) forwarded.delete(name);
        for (const name of names) {
          const value = middleware?.headers.get(`x-middleware-request-${name}`);
          if (value !== null && value !== undefined) forwarded.set(name, value);
        }
      }
      const rewrite = middleware?.headers.get('x-middleware-rewrite');
      const destination = rewrite
        ? new URL(rewrite, initial.url)
        : new URL(initial.url);
      let result: Response;
      if (destination.origin !== initial.nextUrl.origin) {
        if (!allowedOrigins.has(destination.origin))
          throw new Error('Unexpected external middleware rewrite');
        result = await fetchExternalRewrite(
          destination,
          requestInit(initial, forwarded)
        );
      } else {
        const next = toNextRequest(
          destination,
          requestInit(initial, forwarded),
          basePath
        );
        result = await withBridgeRequest(
          { ...context, request: next, cookieSource: next.headers },
          () => dispatch(next)
        );
      }
      const merged = new Headers(result.headers);
      merged.delete('set-cookie');
      if (middleware) {
        for (const [name, value] of middleware.headers) {
          if (name !== 'set-cookie' && !name.startsWith('x-middleware-'))
            merged.set(name, value);
        }
        appendCookies(middleware.headers, merged);
      }
      appendCookies(result.headers, merged);
      for (const [name, value] of responseHeaders)
        if (name !== 'set-cookie') merged.set(name, value);
      appendCookies(responseHeaders, merged);
      keepCookieWritesPrivate(merged);
      const response = new Response(result.body, result);
      for (const name of [...response.headers.keys()])
        response.headers.delete(name);
      for (const [name, value] of merged)
        if (name !== 'set-cookie') response.headers.set(name, value);
      appendCookies(merged, response.headers);
      return response;
    }
  );
}
