import { withAppBase } from '../core/app-url';
import { maybeBridgeRequest } from '../core/request-context';
import type { RouteParams } from '../core/route-match';

/**
 * Params of the page the bridge is rendering in this request. Keyed by a
 * global symbol so every environment's copy of this module shares it.
 */
export const PAGE_PARAMS = Symbol.for('tuturuuu.start-bridge.page-params');
export const PAGE_SEARCH = Symbol.for('tuturuuu.start-bridge.page-search');
export const RAW_SEARCH_PARAMS = Symbol.for('tuturuuu.start-bridge.raw-search');
/** Serializable history/router state key carrying the exact raw `?query` string. */
export const RAW_SEARCH_STATE_KEY = '__tuturuuuRawSearch';
/** Ephemeral intent id linking a router location to an in-memory bridge navigation/preload. */
export const RAW_SEARCH_INTENT_KEY = '__tuturuuuRawSearchIntent';

export type RawSearchIntentKind = 'navigate' | 'preload';

interface RawSearchIntentEntry {
  pathname: string;
  rawSearch: string;
  kind: RawSearchIntentKind;
  activeLocation?: object;
}

const MAX_RAW_SEARCH_INTENTS = 64;
const rawSearchIntents = new Map<string, RawSearchIntentEntry>();
let nextRawSearchIntentSeq = 0;

/** Extracts the exact raw `?query` (including bare `?`) from a URL or path. */
export function rawSearchFromHref(href: string | undefined): string {
  if (!href) return '';
  const withoutHash = href.split('#', 1)[0] ?? '';
  const question = withoutHash.indexOf('?');
  return question >= 0 ? withoutHash.slice(question) : '';
}

function pathnameFromHref(href: string): string {
  return href.split(/[?#]/u, 1)[0] || '/';
}

/** Reads TanStack History's unique per-entry key from `location.state`, if present. */
export function readHistoryKey(state: unknown): string | undefined {
  if (!state || typeof state !== 'object') return undefined;
  const record = state as Record<string, unknown>;
  if (typeof record.__TSR_key === 'string' && record.__TSR_key.length > 0) {
    return record.__TSR_key;
  }
  if (typeof record.key === 'string' && record.key.length > 0) {
    return record.key;
  }
  return undefined;
}

/** True when `state` carries TanStack History's numeric entry index. */
export function hasHistoryIndex(state: unknown): boolean {
  if (!state || typeof state !== 'object') return false;
  return typeof (state as Record<string, unknown>).__TSR_index === 'number';
}

function createRawSearchIntentState(
  href: string,
  kind: RawSearchIntentKind
): Record<string, string> {
  const rawSearch = rawSearchFromHref(href);
  if (typeof window === 'undefined') {
    return { [RAW_SEARCH_STATE_KEY]: rawSearch };
  }
  nextRawSearchIntentSeq += 1;
  const intentId = `${kind}-${nextRawSearchIntentSeq}-${Math.random().toString(36).slice(2, 10)}`;
  rawSearchIntents.set(intentId, {
    pathname: pathnameFromHref(href),
    rawSearch,
    kind,
  });
  if (rawSearchIntents.size > MAX_RAW_SEARCH_INTENTS) {
    const oldest = rawSearchIntents.keys().next().value;
    if (oldest !== undefined) rawSearchIntents.delete(oldest);
  }
  return {
    [RAW_SEARCH_STATE_KEY]: rawSearch,
    [RAW_SEARCH_INTENT_KEY]: intentId,
  };
}

/**
 * Builds router location state for a trusted bridge navigation (`Link` click,
 * `useRouter().push/replace`), binding the exact raw `?query` to an ephemeral
 * in-memory intent separate from untrusted persisted history state.
 */
export function rawSearchNavigationState(href: string): Record<string, string> {
  return createRawSearchIntentState(href, 'navigate');
}

/**
 * Builds router location state for a trusted bridge preload (`Link` hover/touch,
 * `useRouter().prefetch`), kept isolated from committed navigation state.
 */
export function rawSearchPreloadState(href: string): Record<string, string> {
  return createRawSearchIntentState(href, 'preload');
}

/** Backward-compatible alias for `rawSearchNavigationState`. */
export function rawSearchState(href: string): Record<string, string> {
  return rawSearchNavigationState(href);
}

/** Reads the raw `?query` string bound to a router location's `state`, if any. */
export function readRawSearchState(state: unknown): string | undefined {
  if (!state || typeof state !== 'object') return undefined;
  const value = (state as Record<string, unknown>)[RAW_SEARCH_STATE_KEY];
  return typeof value === 'string' ? value : undefined;
}

/** Reads the ephemeral bridge raw-search intent id from `location.state`, if any. */
export function readRawSearchIntent(state: unknown): string | undefined {
  if (!state || typeof state !== 'object') return undefined;
  const value = (state as Record<string, unknown>)[RAW_SEARCH_INTENT_KEY];
  return typeof value === 'string' ? value : undefined;
}

/**
 * Consumes a trusted in-flight navigation intent once its location commits,
 * returning its raw `?query` string so the browser history URL can preserve
 * exact bytes (keeping SSR reload and history back/forward aligned) while
 * preventing inherited `state: true` navigations from ever reusing the intent.
 */
export function consumeCommittedRawSearchIntent(
  state: unknown
): string | undefined {
  const intentId = readRawSearchIntent(state);
  if (!intentId) return undefined;
  const entry = rawSearchIntents.get(intentId);
  if (!entry || entry.kind !== 'navigate') return undefined;
  rawSearchIntents.delete(intentId);
  const stateSearch = readRawSearchState(state);
  return stateSearch === entry.rawSearch ? entry.rawSearch : undefined;
}

/**
 * Resolves a trusted in-flight bridge raw-search intent for the exact router
 * `location` currently transitioning or preloading.
 */
export function resolveRawSearchIntent(
  location: object & { state?: unknown },
  options: {
    pathname: string;
    pathOnly: string;
    cause?: 'enter' | 'stay' | 'preload';
    matchesNormalized: (rawSearch: string) => boolean;
  }
): string | undefined {
  const intentId = readRawSearchIntent(location.state);
  if (!intentId) return undefined;
  const entry = rawSearchIntents.get(intentId);
  if (!entry) return undefined;

  const expectedKind: RawSearchIntentKind =
    options.cause === 'preload' ? 'preload' : 'navigate';
  if (entry.kind !== expectedKind) return undefined;

  const stateSearch = readRawSearchState(location.state);
  if (stateSearch !== entry.rawSearch) return undefined;

  const expectedPath = withAppBase(options.pathname);
  if (
    entry.pathname !== options.pathname &&
    entry.pathname !== options.pathOnly &&
    entry.pathname !== expectedPath
  ) {
    return undefined;
  }

  if (!options.matchesNormalized(entry.rawSearch)) return undefined;

  if (entry.activeLocation === location) {
    return entry.rawSearch;
  }
  if (entry.activeLocation !== undefined) {
    return undefined;
  }
  entry.activeLocation = location;
  return entry.rawSearch;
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
