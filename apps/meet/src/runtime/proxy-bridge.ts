import { refuseMachineRedirect } from '@tuturuuu/start-bridge/app-redirect';
import {
  defaultProxyMatches,
  forwardedRequestInit,
  keepCookieWritesPrivate,
  keepResponseCookiesPrivate,
  toNextRequest,
  withoutMiddlewareHeaders,
} from '@tuturuuu/start-bridge/proxy-bridge';
import { createProxyMatcher } from '@tuturuuu/start-bridge/proxy-matcher';
import type { NextRequest } from 'next/dist/server/web/spec-extension/request';
import type { NextResponse } from 'next/dist/server/web/spec-extension/response';
import { config as proxyConfig } from '../proxy';
import { type MeetRequestContext, withMeetRequest } from './request-context';

type Proxy = (request: NextRequest) => Promise<NextResponse>;
type Dispatch = (request: NextRequest) => Promise<Response>;

function appendCookies(from: Headers, to: Headers) {
  for (const value of from.getSetCookie()) to.append('set-cookie', value);
}

/** The proxy's own `config.matcher`, evaluated like Next. */
export const proxyMatches = createProxyMatcher(
  proxyConfig.matcher,
  defaultProxyMatches
);

export async function dispatchThroughMeetProxy({
  request,
  alwaysProxy = false,
  proxy,
  dispatch,
  waitUntil,
  cloudflare,
  observeLoginNavigation,
  basePath = '',
  nonce,
}: {
  request: Request;
  /** Run `proxy` for every request; server functions set it. */
  alwaysProxy?: boolean;
  basePath?: string;
  nonce?: string;
  proxy: Proxy;
  dispatch: Dispatch;
  waitUntil: (work: Promise<unknown>) => void;
  cloudflare?: MeetRequestContext['cloudflare'];
  observeLoginNavigation?: MeetRequestContext['observeLoginNavigation'];
}) {
  const initial = toNextRequest(request, undefined, basePath);
  const responseHeaders = new Headers();
  return withMeetRequest(
    {
      request: initial,
      responseHeaders,
      basePath,
      nonce,
      waitUntil,
      cloudflare,
      observeLoginNavigation,
    },
    async () => {
      const middleware =
        alwaysProxy || proxyMatches(initial.nextUrl.pathname)
          ? await proxy(initial)
          : null;
      if (
        middleware &&
        !middleware.headers.has('x-middleware-next') &&
        !middleware.headers.has('x-middleware-rewrite')
      ) {
        if (middleware.status >= 400)
          return keepResponseCookiesPrivate(
            withoutMiddlewareHeaders(middleware)
          );
        appendCookies(responseHeaders, middleware.headers);
        return keepResponseCookiesPrivate(
          withoutMiddlewareHeaders(
            refuseMachineRedirect(initial, initial.nextUrl.pathname, middleware)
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
      if (destination.origin !== initial.nextUrl.origin)
        throw new Error('Unexpected external Meet middleware rewrite');
      const next = toNextRequest(
        destination,
        forwardedRequestInit(initial, forwarded),
        basePath
      );
      const result = await withMeetRequest(
        {
          request: next,
          responseHeaders,
          basePath,
          nonce,
          waitUntil,
          cloudflare,
          observeLoginNavigation,
        },
        () => dispatch(next)
      );
      // Middleware cookies come before the route's own, so a route that signs out
      // or switches account wins over a session renewed on the same request.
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
