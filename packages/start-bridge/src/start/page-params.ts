import { maybeBridgeRequest } from '../core/request-context';
import type { RouteParams } from '../core/route-match';

/**
 * Params of the page the bridge is rendering in this request. Keyed by a
 * global symbol so every environment's copy of this module shares it.
 */
export const PAGE_PARAMS = Symbol.for('tuturuuu.start-bridge.page-params');
export const PAGE_SEARCH = Symbol.for('tuturuuu.start-bridge.page-search');
export const RAW_SEARCH_PARAMS = Symbol.for('tuturuuu.start-bridge.raw-search');

interface PendingNavigation {
  pathname: string;
  rawSearch: string;
}

const PENDING_NAVIGATION = Symbol.for(
  'tuturuuu.start-bridge.pending-navigation'
);

/** Extracts the exact raw `?query` (including bare `?`) from a URL or path. */
export function rawSearchFromHref(href: string | undefined): string {
  if (!href) return '';
  const withoutHash = href.split('#', 1)[0] ?? '';
  const question = withoutHash.indexOf('?');
  return question >= 0 ? withoutHash.slice(question) : '';
}

/**
 * Attaches the exact raw `?query` string to a `searchParams` record as a
 * non-enumerable symbol property so it crosses the render boundary even when
 * no bridge request context is installed, without altering keys or equality.
 */
export function attachRawSearch<T extends Record<string, unknown>>(
  params: T,
  rawSearch: string
): T {
  Object.defineProperty(params, RAW_SEARCH_PARAMS, {
    value: rawSearch,
    enumerable: false,
    configurable: true,
  });
  return params;
}

/** Reads the exact raw `?query` carried on a `searchParams` record, if any. */
export function rawSearchFromSearchParams(
  params: Record<string, unknown> | undefined
): string | undefined {
  if (!params || typeof params !== 'object') return undefined;
  const value = Reflect.get(params, RAW_SEARCH_PARAMS);
  return typeof value === 'string' ? value : undefined;
}

/**
 * Records the raw client-navigation target before TanStack Router parses and
 * re-serializes search params, so the loader forwards the original raw query.
 */
export function rememberPendingNavigationHref(href: string) {
  if (typeof window === 'undefined') return;
  const withoutHash = href.split('#', 1)[0] ?? '';
  const question = withoutHash.indexOf('?');
  const pathname = question >= 0 ? withoutHash.slice(0, question) : withoutHash;
  const rawSearch = question >= 0 ? withoutHash.slice(question) : '';
  (globalThis as { [PENDING_NAVIGATION]?: PendingNavigation | null })[
    PENDING_NAVIGATION
  ] = { pathname, rawSearch };
}

export function consumePendingNavigationHref(): PendingNavigation | null {
  if (typeof window === 'undefined') return null;
  const store = globalThis as {
    [PENDING_NAVIGATION]?: PendingNavigation | null;
  };
  const pending = store[PENDING_NAVIGATION] ?? null;
  store[PENDING_NAVIGATION] = null;
  return pending;
}

export function currentPageParams(): RouteParams {
  const value = maybeBridgeRequest()?.locals.get(PAGE_PARAMS);
  return (value as RouteParams | undefined) ?? {};
}

export function currentPageSearch(): string | undefined {
  const value = maybeBridgeRequest()?.locals.get(PAGE_SEARCH);
  return typeof value === 'string' ? value : undefined;
}

export function setPageParams(params: RouteParams) {
  const context = maybeBridgeRequest();
  if (!context) return;
  context.locals.set(PAGE_PARAMS, params);
  // `next/root-params` reads the root segment the adapter resolved.
  if (typeof params.locale === 'string')
    context.rootParams = { ...context.rootParams, locale: params.locale };
}

export function setPageSearch(search: string) {
  const context = maybeBridgeRequest();
  if (!context) return;
  context.locals.set(PAGE_SEARCH, search);
}

/** Request locale: page param, middleware header, `NEXT_LOCALE`, default. */
export function requestLocale(
  locales: readonly string[] = ['en', 'vi'],
  fallback = 'en'
) {
  const param = currentPageParams().locale;
  if (typeof param === 'string' && locales.includes(param)) return param;
  const request = maybeBridgeRequest()?.request;
  const header = request?.headers.get('x-next-intl-locale');
  if (header && locales.includes(header)) return header;
  const cookie = /(?:^|;\s*)NEXT_LOCALE=([^;]+)/u.exec(
    request?.headers.get('cookie') ?? ''
  )?.[1];
  return cookie && locales.includes(cookie) ? cookie : fallback;
}
