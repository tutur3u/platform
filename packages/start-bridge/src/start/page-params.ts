import {
  defaultParseSearch,
  defaultStringifySearch,
} from '@tanstack/router-core';
import { maybeBridgeRequest } from '../core/request-context';
import type { RouteParams } from '../core/route-match';

/**
 * Params of the page the bridge is rendering in this request. Keyed by a
 * global symbol so every environment's copy of this module shares it.
 */
export const PAGE_PARAMS = Symbol.for('tuturuuu.start-bridge.page-params');
export const PAGE_SEARCH = Symbol.for('tuturuuu.start-bridge.page-search');
export const RAW_SEARCH_PARAMS = Symbol.for('tuturuuu.start-bridge.raw-search');
const RAW_SEARCH_META = Symbol.for('tuturuuu.start-bridge.raw-search-meta');

interface RawSearchMeta {
  /** Exact raw `?query` string (either `""` or starting with `"?"`). */
  raw: string;
  /** Default-stringified snapshot at parse time to detect caller edits. */
  normalized: string;
}

function safeDefaultStringifySearch(search: Record<string, unknown>): string {
  try {
    return defaultStringifySearch(search);
  } catch {
    return '';
  }
}

/** Extracts the exact raw `?query` (including bare `?`) from a URL or path. */
export function rawSearchFromHref(href: string | undefined): string {
  if (!href) return '';
  const withoutHash = href.split('#', 1)[0] ?? '';
  const question = withoutHash.indexOf('?');
  return question >= 0 ? withoutHash.slice(question) : '';
}

/**
 * Router `parseSearch` that retains the exact raw `?query` bytes alongside
 * TanStack Router's default parsed values. Stored on an enumerable Symbol so
 * `{ ...parentSearch }` spreads carry it into `loaderDeps` while `Object.keys`,
 * `for..in`, and `JSON.stringify` stay unchanged for consumers.
 */
export function parseBridgeSearch(searchStr: string): Record<string, unknown> {
  const raw =
    searchStr.length === 0
      ? ''
      : searchStr[0] === '?'
        ? searchStr
        : `?${searchStr}`;
  const parsed = defaultParseSearch(raw) as Record<string, unknown>;
  const normalized = safeDefaultStringifySearch(parsed);
  Object.defineProperty(parsed, RAW_SEARCH_META, {
    value: { raw, normalized } satisfies RawSearchMeta,
    enumerable: true,
    configurable: true,
  });
  return parsed;
}

/**
 * Router `stringifySearch` that round-trips the exact raw `?query` bytes
 * whenever the parsed search object has not been edited by a caller (e.g.
 * `navigate({ search: (prev) => ({ ...prev, tab: 2 }) })`).
 */
export function stringifyBridgeSearch(search: Record<string, unknown>): string {
  const meta =
    search && typeof search === 'object'
      ? ((search as Record<symbol, unknown>)[RAW_SEARCH_META] as
          | RawSearchMeta
          | undefined)
      : undefined;
  if (meta && safeDefaultStringifySearch(search) === meta.normalized) {
    return meta.raw;
  }
  return safeDefaultStringifySearch(search);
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
