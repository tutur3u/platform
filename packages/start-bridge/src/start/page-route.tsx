import {
  HeadContent,
  notFound,
  redirect,
  Scripts,
  useLoaderData,
  useMatches,
} from '@tanstack/react-router';
import { type ReactNode, useEffect } from 'react';
import { withAppBase } from '../core/app-url';
import { appBaseHeadScript, trustedTypesHeadScript } from './base-path';
import type { BridgeHead } from './metadata';
import { rawSearchFromHref, stringifyBridgeSearch } from './page-params';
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

export { parseBridgeSearch, stringifyBridgeSearch } from './page-params';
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

function readHistoryKey(state: unknown): string | undefined {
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

/**
 * Builds the exact app-relative href passed to `options.load`. With
 * `parseBridgeSearch` + `stringifyBridgeSearch` installed on the router,
 * `location.href` already carries raw query bytes verbatim; this helper also
 * preserves a bare `?` when `URL` serialization under a mounted `basepath` or
 * DOM `window.location.search` on initial load drops it.
 */
export function bridgeLoaderHref(
  location: {
    href: string;
    pathname?: string;
    searchStr?: string;
    state?: unknown;
  },
  rawSearch?: string,
  cause?: 'enter' | 'stay' | 'preload'
): string {
  const effectiveRaw = rawSearch ?? location.searchStr ?? '';
  if (effectiveRaw === '?' && !location.href.includes('?')) {
    const hashIndex = location.href.indexOf('#');
    return hashIndex >= 0
      ? `${location.href.slice(0, hashIndex)}?${location.href.slice(hashIndex)}`
      : `${location.href}?`;
  }
  if (
    effectiveRaw === '' &&
    !location.href.includes('?') &&
    cause !== 'preload' &&
    typeof window !== 'undefined'
  ) {
    const locationKey = readHistoryKey(location.state);
    const browserKey = readHistoryKey(window.history.state);
    if (locationKey !== undefined && browserKey === locationKey) {
      const pathOnly =
        location.href.split(/[?#]/u, 1)[0] ?? location.pathname ?? '/';
      const pathname = location.pathname ?? pathOnly;
      const expectedPath = withAppBase(pathname);
      if (
        (window.location.pathname === expectedPath ||
          window.location.pathname === pathname ||
          window.location.pathname === pathOnly) &&
        rawSearchFromHref(window.location.href) === '?'
      ) {
        const hashIndex = location.href.indexOf('#');
        return hashIndex >= 0
          ? `${location.href.slice(0, hashIndex)}?${location.href.slice(hashIndex)}`
          : `${location.href}?`;
      }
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
    loaderDeps: ({ search }: { search: Record<string, unknown> }) => ({
      raw: stringifyBridgeSearch(search),
    }),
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
      deps?: { raw?: string };
    }) => {
      const requestHref = bridgeLoaderHref(location, deps?.raw, cause);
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
