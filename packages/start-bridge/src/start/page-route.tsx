import {
  HeadContent,
  notFound,
  redirect,
  Scripts,
  useLoaderData,
  useLocation,
  useMatches,
} from '@tanstack/react-router';
import {
  defaultParseSearch,
  defaultStringifySearch,
} from '@tanstack/router-core';
import { type ReactNode, useEffect, useRef } from 'react';
import { withAppBase } from '../core/app-url';
import { appBaseHeadScript, trustedTypesHeadScript } from './base-path';
import type { BridgeHead } from './metadata';
import {
  consumeCommittedRawSearchIntent,
  rawSearchFromHref,
  readHistoryKey,
  readRawSearchState,
  resolveRawSearchIntent,
} from './page-params';
import {
  announceSessionExpired,
  BridgeSessionExpiredError,
  isSessionExpiredPayload,
} from './session-expired';
import { BridgeSessionNotice } from './session-notice';
import { settleServerContent } from './settle-content';
import {
  type BridgeStatusOptions,
  createBridgeStatusComponents,
} from './status-route';

export type { BridgeStatusOptions } from './status-route';

/**
 * Start routes for the generic page adapter. The app's generated
 * `page-route.tsx` owns the server function (so Start compiles it) and passes
 * its caller here; this module only shapes route options and the document.
 */
export interface BridgePageData {
  pattern: string;
  head: BridgeHead;
  html: Record<string, string | number | boolean>;
  body: Record<string, string | number | boolean>;
  /** The RSC renderable returned by `renderServerComponent`. */
  content: unknown;
  /** The router pathname this data was loaded for (set by the loader). */
  pathname?: string;
}

export interface BridgePageRouteOptions {
  /** Loads the page for an app-relative href; `null` means not found. */
  load: (href: string) => Promise<BridgePageData | null>;
}

/**
 * A client navigation reaches the function proxy first, and Start hands its
 * JSON refusal to the loader as if it were the page. An ended session loads
 * the same address as a document, so the app's own proxy decides: a protected
 * page goes to sign-in and a public page opens signed out. Any other refusal
 * (verification needed, service unavailable) shows the error page, because a
 * document load would only print the same JSON. The full address is checked and
 * passed on, because a path that starts with `//` names another host.
 */
function refuseNonPage(data: unknown, href: string): never {
  const refusal = data as { code?: unknown; error?: unknown } | undefined;
  if (
    typeof document !== 'undefined' &&
    refusal?.error === 'Unauthorized' &&
    !refusal.code
  ) {
    const target = new URL(withAppBase(href), window.location.origin);
    if (target.origin === window.location.origin)
      throw redirect({ href: target.href, reloadDocument: true });
  }
  throw new Error('The page request was refused');
}

function matchesRouterSearch(rawSearch: string, searchStr: string): boolean {
  try {
    return defaultStringifySearch(defaultParseSearch(rawSearch)) === searchStr;
  } catch {
    return false;
  }
}

/**
 * Strict decoded equality for untrusted/persisted `location.state` raw search.
 * Requires TanStack normalization agreement plus identical bare-`?` presence,
 * decoded key set, per-key multiplicity, and decoded string values in order.
 * Rejects normalization collisions such as `?refresh=1.0` vs `?refresh=1`,
 * `?a=1&a=3` vs `?a=%5B1%2C3%5D`, and `?` vs `""`.
 */
export function matchesPersistedSearch(
  rawSearch: string,
  searchStr: string
): boolean {
  if (!matchesRouterSearch(rawSearch, searchStr)) return false;
  if (searchStr === '') return rawSearch === '';
  if (rawSearch === '') return false;

  const rawByKey = new Map<string, string[]>();
  for (const [key, value] of new URLSearchParams(rawSearch).entries()) {
    const existing = rawByKey.get(key);
    if (existing) existing.push(value);
    else rawByKey.set(key, [value]);
  }

  const routerByKey = new Map<string, string[]>();
  for (const [key, value] of new URLSearchParams(searchStr).entries()) {
    const existing = routerByKey.get(key);
    if (existing) existing.push(value);
    else routerByKey.set(key, [value]);
  }

  if (rawByKey.size !== routerByKey.size) return false;
  for (const [key, rawValues] of rawByKey) {
    const routerValues = routerByKey.get(key);
    if (!routerValues || routerValues.length !== rawValues.length) return false;
    for (let i = 0; i < rawValues.length; i += 1) {
      if (rawValues[i] !== routerValues[i]) return false;
    }
  }
  return true;
}

/**
 * Recovers the exact raw `?query` string (including interleaved duplicate keys,
 * `%20` escapes, and bare `?`) for the specific router `location` being loaded.
 *
 * 1. Trusted in-flight bridge navigation or preload (ephemeral per-call intent
 *    minted by `Link`, `useRouter`, or `useIntentPreload`).
 * 2. Actual browser URL bytes (`window.location.href`) on committed document
 *    and history loads (never read during `preload`).
 * 3. Persisted `location.state` raw search, accepted only when
 *    `matchesPersistedSearch` proves identical decoded keys, multiplicity, and
 *    string values.
 * 4. Fallback to `location.href`.
 */
export function rawLoaderHref(
  location: {
    href: string;
    pathname?: string;
    searchStr?: string;
    state?: unknown;
  },
  cause?: 'enter' | 'stay' | 'preload',
  context?: { isCommittedBrowserLoad?: boolean }
): string {
  if (typeof window === 'undefined') return location.href;
  const pathOnly =
    location.href.split(/[?#]/u, 1)[0] ?? location.pathname ?? '/';
  const pathname = location.pathname ?? pathOnly;
  const hashIndex = location.href.indexOf('#');
  const hash = hashIndex >= 0 ? location.href.slice(hashIndex) : '';
  const searchStr = location.searchStr ?? rawSearchFromHref(location.href);

  const inFlightSearch = resolveRawSearchIntent(location, {
    pathname,
    pathOnly,
    cause,
    matchesNormalized: (raw) => matchesRouterSearch(raw, searchStr),
  });
  if (inFlightSearch !== undefined) {
    return `${pathOnly}${inFlightSearch}${hash}`;
  }

  const readBrowserBytes =
    cause !== 'preload' && (context?.isCommittedBrowserLoad ?? true);
  if (readBrowserBytes) {
    const current = window.location;
    const expectedPath = withAppBase(pathname);
    if (
      current.pathname === expectedPath ||
      current.pathname === pathname ||
      current.pathname === pathOnly
    ) {
      const browserSearch = rawSearchFromHref(current.href);
      if (
        browserSearch !== searchStr &&
        matchesRouterSearch(browserSearch, searchStr)
      ) {
        return `${pathOnly}${browserSearch}${hash}`;
      }
    }
  }

  const stateSearch = readRawSearchState(location.state);
  if (
    stateSearch !== undefined &&
    matchesPersistedSearch(stateSearch, searchStr)
  ) {
    return `${pathOnly}${stateSearch}${hash}`;
  }

  return location.href;
}

export function createBridgePageRoute(options: BridgePageRouteOptions) {
  const { BridgeError } = createBridgeStatusComponents();
  // The page this browser tab shows, so a revalidation that meets an ended
  // session can keep it on screen. Recorded once the page is committed (an
  // effect), so a server-rendered or preloaded page counts too (the client
  // loader never ran for those) and an abandoned render never does. Effects
  // never run on the server, where route options are shared by every request.
  let shown: { pathname: string; data: BridgePageData } | null = null;
  let hasCommitted = false;
  // Client-only map of the exact raw requestHref that populated each
  // (pathname + loaderDeps) match, so distinct raw queries that normalize to
  // the same TanStack `search` (e.g. `?refresh=1` vs `?refresh=1.0`,
  // `?a=1&a=3` vs `?a=%5B1%2C3%5D`, or `?` vs `""`) never reuse each other's
  // cached match.
  const loadedHrefByMatch = new Map<string, string>();
  const matchCacheKey = (pathname: string, deps: unknown) =>
    `${pathname}\u0000${JSON.stringify(deps ?? '')}`;
  const isCommittedBrowserLoad = (
    location: { state?: unknown },
    cause?: 'enter' | 'stay' | 'preload'
  ) => {
    if (cause === 'preload' || typeof window === 'undefined') return false;
    const locationKey = readHistoryKey(location.state);
    if (locationKey === undefined) return !hasCommitted;
    return readHistoryKey(window.history.state) === locationKey;
  };

  function BridgePageView() {
    const data = useLoaderData({ strict: false }) as BridgePageData | undefined;
    const currentLocation = useLocation();
    const locationRef = useRef(currentLocation);
    locationRef.current = currentLocation;
    useEffect(() => {
      if (data?.pathname !== undefined)
        shown = { pathname: data.pathname, data };
      hasCommitted = true;
      const loc = locationRef.current;
      const historyKey = readHistoryKey(loc.state);
      const committedRawSearch = consumeCommittedRawSearchIntent(loc.state);
      if (
        committedRawSearch !== undefined &&
        typeof window !== 'undefined' &&
        historyKey !== undefined &&
        readHistoryKey(window.history.state) === historyKey
      ) {
        const expectedPath = withAppBase(loc.pathname);
        if (
          (window.location.pathname === expectedPath ||
            window.location.pathname === loc.pathname) &&
          rawSearchFromHref(window.location.href) !== committedRawSearch &&
          matchesRouterSearch(committedRawSearch, loc.searchStr)
        ) {
          const nativeReplaceState =
            typeof History !== 'undefined' && History.prototype?.replaceState
              ? History.prototype.replaceState
              : window.history.replaceState;
          nativeReplaceState.call(
            window.history,
            window.history.state,
            '',
            `${window.location.pathname}${committedRawSearch}${window.location.hash}`
          );
        }
      }
    }, [data]);
    return <>{data?.content as ReactNode}</>;
  }
  return {
    loaderDeps: ({ search }: { search: Record<string, unknown> }) => search,
    shouldReload: ({
      location,
      cause,
      deps,
    }: {
      location: {
        href: string;
        pathname: string;
        searchStr?: string;
        state?: unknown;
      };
      cause?: 'enter' | 'stay' | 'preload';
      deps?: unknown;
    }) => {
      if (typeof window === 'undefined') return undefined;
      const targetHref = rawLoaderHref(location, cause, {
        isCommittedBrowserLoad: isCommittedBrowserLoad(location, cause),
      });
      const key = matchCacheKey(location.pathname, deps);
      const loadedHref = loadedHrefByMatch.get(key);
      if (loadedHref !== undefined) {
        return loadedHref !== targetHref ? true : undefined;
      }
      const current = window.location;
      const expectedPath = withAppBase(location.pathname);
      if (
        current.pathname === expectedPath ||
        current.pathname === location.pathname
      ) {
        const pathOnly =
          location.href.split(/[?#]/u, 1)[0] ?? location.pathname;
        const hashIndex = location.href.indexOf('#');
        const hash = hashIndex >= 0 ? location.href.slice(hashIndex) : '';
        const browserHref = `${pathOnly}${rawSearchFromHref(current.href)}${hash}`;
        if (browserHref !== targetHref) return true;
      }
      return undefined;
    },
    loader: async ({
      location,
      abortController,
      cause,
      deps,
    }: {
      location: {
        href: string;
        pathname: string;
        searchStr?: string;
        state?: unknown;
      };
      abortController?: AbortController;
      cause?: 'enter' | 'stay' | 'preload';
      deps?: unknown;
    }) => {
      const requestHref = rawLoaderHref(location, cause, {
        isCommittedBrowserLoad: isCommittedBrowserLoad(location, cause),
      });
      const data: unknown = await options.load(requestHref);
      if (isSessionExpiredPayload(data)) {
        // The page on screen (a refresh, or only its search params changed,
        // as forms that mirror fields into the URL do): keep it, and
        // everything typed in it. Never reload it by itself.
        if (cause !== 'preload' && shown?.pathname === location.pathname) {
          announceSessionExpired();
          return shown.data;
        }
        // A different page being entered holds nothing typed yet: reload it
        // once through sign-in (e.g. the invoice page right after a save).
        throw new BridgeSessionExpiredError({
          autoReload: cause !== 'preload',
        });
      }
      if (!data) throw notFound();
      if (!isPageData(data)) refuseNonPage(data, location.href);
      const page: BridgePageData = {
        ...(data as BridgePageData),
        pathname: location.pathname,
      };
      // The next tree replaces the mounted one in a synchronous render; let
      // its pending chunks arrive first so mounted layouts never fall back.
      await settleServerContent(page.content, {
        signal: abortController?.signal,
      });
      if (typeof window !== 'undefined' && !abortController?.signal.aborted) {
        loadedHrefByMatch.set(
          matchCacheKey(location.pathname, deps),
          requestHref
        );
      }
      return page;
    },
    head: ({ loaderData }: { loaderData?: BridgePageData }) =>
      loaderData ? loaderData.head : {},
    component: BridgePageView,
    errorComponent: BridgeError,
  };
}

function isPageData(value: unknown): value is BridgePageData {
  return typeof value === 'object' && value !== null && 'html' in value;
}

/** Start shell carrying the matched page's root `<html>`/`<body>` attributes. */
export function BridgeDocument({ children }: { children: ReactNode }) {
  const matches = useMatches();
  const page = matches.map((match) => match.loaderData).findLast(isPageData);
  return (
    <html lang="en" {...(page?.html ?? {})} suppressHydrationWarning>
      <head>
        <HeadContent />
      </head>
      <body
        {...(page ? page.body : { style: { margin: 0, padding: 0 } })}
        suppressHydrationWarning
      >
        {children}
        <BridgeSessionNotice />
        <Scripts />
      </body>
    </html>
  );
}

/**
 * Root route options for a bridged app. Unknown paths and uncaught render
 * errors show the shared Tuturuuu status page (404 / 500).
 */
export function createBridgeRootRoute(
  status: BridgeStatusOptions & {
    /**
     * Register the Trusted Types `default` policy right after the app base;
     * `scriptUrls` admits exact external script URLs (query included).
     */
    trustedTypes?: boolean | { scriptUrls: readonly string[] };
  } = {}
) {
  const { trustedTypes, ...statusOptions } = status;
  const { BridgeNotFound, BridgeError } =
    createBridgeStatusComponents(statusOptions);
  return {
    // The request's mount must reach the browser before the router starts.
    head: () => ({
      scripts: trustedTypes
        ? [
            appBaseHeadScript(),
            trustedTypesHeadScript(
              undefined,
              typeof trustedTypes === 'object' ? trustedTypes.scriptUrls : []
            ),
          ]
        : [appBaseHeadScript()],
    }),
    shellComponent: BridgeDocument,
    notFoundComponent: BridgeNotFound,
    errorComponent: BridgeError,
  };
}
