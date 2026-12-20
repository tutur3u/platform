import { notFound, redirect } from '@tanstack/router-core';
import { maybeBridgeRequest } from '../core/request-context';
import { dispatchThroughProxy, type NextProxy } from '../next/proxy-bridge';
import { rawSearchFromHref } from './page-params';

/**
 * The app-relative location a page should render for, honouring the app's
 * `proxy.ts` rewrites like Next while the browser keeps the visible URL.
 *
 * - Document requests (SSR): the bridge handler already ran the proxy, and
 *   the request in the bridge context is the one the app sees (rewritten).
 * - Client navigation arrives as a server-function request, which no app
 *   proxy saw, so the proxy runs here for the target: a rewrite re-targets
 *   the page, a redirect becomes a Start redirect, and any other terminal
 *   response reloads the document so the server answers it exactly.
 */
export interface PageLocationOptions {
  /** The app's `proxy.ts` export; without it navigation is not proxied. */
  proxy?: NextProxy;
  /** App-relative server-function base (default `/_serverFn`). */
  serverFnBase?: string;
  /** Middleware matcher over the app-relative pathname. */
  matches?: (pathname: string) => boolean;
}

const ORIGIN = 'http://bridge.invalid';
// URL parsing strips tabs and newlines and treats `\` as `/` in special
// schemes, which could turn `/\t/x` or `/\x` into a protocol-relative URL.
const UNSAFE_HREF = /[\\\u0000-\u001f\u007f]/u;
// Server-function request headers that must not reach a page navigation.
const DROPPED_HEADERS = [
  'content-length',
  'content-type',
  'x-tss-context',
  'x-tss-raw',
  'x-tss-serialized',
];

function stripBase(pathname: string, base: string) {
  return base && (pathname === base || pathname.startsWith(`${base}/`))
    ? pathname.slice(base.length) || '/'
    : pathname;
}

/**
 * A router href: an app path with an optional query, never a URL. Absolute,
 * protocol-relative (`//`), backslash and control-character forms are
 * rejected before any URL is built from them, so a crafted href can never
 * name another origin. Dot segments normalize within the app's origin.
 */
export function parseAppHref(href: unknown): URL | null {
  if (
    typeof href !== 'string' ||
    !href.startsWith('/') ||
    href.startsWith('//') ||
    UNSAFE_HREF.test(href)
  )
    return null;
  const url = new URL(href, ORIGIN);
  // Dot segments may normalize `/a/..//x` into a `//`-leading path.
  return url.origin === ORIGIN && !url.pathname.startsWith('//') ? url : null;
}

/** A same-origin document href preserving raw query bytes and bare `?`. */
function sameOriginHref(origin: string, pathname: string, rawSearch: string) {
  const url = new URL(origin);
  url.pathname = pathname;
  if (url.origin !== origin) throw new Error('Page location left its origin');
  return `${url.origin}${url.pathname}${rawSearch}`;
}

/** A rewrite without its own query keeps the visible one, as Next merges it. */
function located(
  targetHref: string,
  target: URL,
  base: string,
  visibleRawSearch: string
) {
  return `${stripBase(target.pathname, base)}${rawSearchFromHref(targetHref) || visibleRawSearch}`;
}

export async function resolvePageLocation(
  href: string,
  options: PageLocationOptions = {}
): Promise<string> {
  const visible = parseAppHref(href);
  if (!visible) throw notFound();
  const visibleRawSearch = rawSearchFromHref(href);
  const context = maybeBridgeRequest();
  if (!context) return `${visible.pathname}${visibleRawSearch}`;
  const base = context.appBase ?? '';
  const current = new URL(context.request.url);
  const functionBase = options.serverFnBase ?? '/_serverFn';
  const currentPath = stripBase(current.pathname, base);
  const isFunctionCall =
    currentPath === functionBase || currentPath.startsWith(`${functionBase}/`);
  if (!isFunctionCall)
    return located(context.request.url, current, base, visibleRawSearch);
  if (!options.proxy) return `${visible.pathname}${visibleRawSearch}`;

  const documentHref = sameOriginHref(
    current.origin,
    `${base}${stripBase(visible.pathname, base)}`,
    visibleRawSearch
  );
  const documentUrl = new URL(documentHref);
  const headers = new Headers(context.request.headers);
  for (const name of DROPPED_HEADERS) headers.delete(name);
  headers.set('accept', 'text/html');
  let rewritten: URL | undefined;
  let rewrittenHref: string | undefined;
  let response: Response;
  try {
    response = await dispatchThroughProxy({
      request: new Request(documentHref, { headers }),
      proxy: options.proxy,
      basePath: base,
      matches: options.matches,
      waitUntil: context.waitUntil,
      cloudflare: context.cloudflare,
      dispatch: async (next) => {
        rewritten = new URL(next.url);
        rewrittenHref = next.url;
        return new Response(null, { status: 204 });
      },
    });
  } catch {
    // An external rewrite (or a proxy failure): let the document load decide.
    throw redirect({ href: documentHref, reloadDocument: true });
  }
  // Session refreshes and other proxy cookies reach the navigation response.
  for (const cookie of response.headers.getSetCookie())
    context.responseHeaders.append('set-cookie', cookie);
  if (rewritten && rewrittenHref)
    return located(rewrittenHref, rewritten, base, visibleRawSearch);
  const location = response.headers.get('location');
  // The app's own proxy chose this target (e.g. the central login), so a
  // configured external redirect is kept as it would be on a document load.
  if (location && response.status >= 300 && response.status < 400)
    throw redirect({
      href: new URL(location, documentUrl).href,
      reloadDocument: true,
    });
  if (response.status === 404) throw notFound();
  throw redirect({ href: documentHref, reloadDocument: true });
}
