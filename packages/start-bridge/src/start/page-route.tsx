import {
  HeadContent,
  notFound,
  redirect,
  Scripts,
  useLoaderData,
  useMatches,
} from '@tanstack/react-router';
import {
  defaultParseSearch,
  defaultStringifySearch,
} from '@tanstack/router-core';
import { type ReactNode, useEffect } from 'react';
import { withAppBase } from '../core/app-url';
import { appBaseHeadScript, trustedTypesHeadScript } from './base-path';
import type { BridgeHead } from './metadata';
import { rawSearchFromHref, readRawSearchState } from './page-params';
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
 * Recovers the exact raw `?query` string (including interleaved duplicate keys,
 * `%20` escapes, and bare `?`) for the specific router `location` being loaded.
 *
 * - Prefers the raw search bound directly to `location.state` (set per
 *   navigation/preload target and persisted in browser history entries),
 *   verified against TanStack's normalized `searchStr` so stale inherited
 *   state can never override a different query.
 * - Never reads `window.location` during a `preload` (`cause === 'preload'`),
 *   so same-path preloads always load their own target query.
 * - For initial loads or external history entries without bridge state, reads
 *   `window.location` only when both pathname AND normalized parsed search
 *   match the target location.
 * - On the server, `resolvePageLocation` reads the incoming `Request` URL.
 */
export function rawLoaderHref(
  location: {
    href: string;
    pathname?: string;
    searchStr?: string;
    state?: unknown;
  },
  cause?: 'enter' | 'stay' | 'preload'
): string {
  if (typeof window === 'undefined') return location.href;
  const pathOnly =
    location.href.split(/[?#]/u, 1)[0] ?? location.pathname ?? '/';
  const pathname = location.pathname ?? pathOnly;
  const hashIndex = location.href.indexOf('#');
  const hash = hashIndex >= 0 ? location.href.slice(hashIndex) : '';
  const searchStr = location.searchStr ?? rawSearchFromHref(location.href);

  const stateSearch = readRawSearchState(location.state);
  if (
    stateSearch !== undefined &&
    matchesRouterSearch(stateSearch, searchStr)
  ) {
    return `${pathOnly}${stateSearch}${hash}`;
  }

  if (cause === 'preload') return location.href;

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
  function BridgePageView() {
    const data = useLoaderData({ strict: false }) as BridgePageData | undefined;
    useEffect(() => {
      if (data?.pathname !== undefined)
        shown = { pathname: data.pathname, data };
    }, [data]);
    return <>{data?.content as ReactNode}</>;
  }
  return {
    loader: async ({
      location,
      abortController,
      cause,
    }: {
      location: {
        href: string;
        pathname: string;
        searchStr?: string;
        state?: unknown;
      };
      abortController?: AbortController;
      cause?: 'enter' | 'stay' | 'preload';
    }) => {
      const requestHref = rawLoaderHref(location, cause);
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
