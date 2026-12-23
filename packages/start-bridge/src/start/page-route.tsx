import {
  HeadContent,
  notFound,
  redirect,
  Scripts,
  useLoaderData,
  useMatches,
  useRouter,
} from '@tanstack/react-router';
import { searchIdentity } from '@tuturuuu/utils/search-identity';
import {
  Fragment,
  type ReactNode,
  useLayoutEffect,
  useSyncExternalStore,
} from 'react';
import { pageLifetime } from './page-lifetime';
import type { PageScope } from './page-scope';

import { withAppBase } from '../core/app-url';
import { appBaseHeadScript, trustedTypesHeadScript } from './base-path';
import type { BridgeHead } from './metadata';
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

export { invalidateBridgePages } from './page-events';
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
  scope?: PageScope;
  generation?: number;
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
    return reloadPage(href);
  }
  throw new Error('The page request was refused');
}

function reloadPage(href: string): never {
  const target = new URL(withAppBase(href), window.location.origin);
  if (target.origin !== window.location.origin)
    throw new Error('The page request was refused');
  throw redirect({ href: target.href, reloadDocument: true });
}

export function createBridgePageRoute(options: BridgePageRouteOptions) {
  const { BridgeError } = createBridgeStatusComponents();
  const lifetime = pageLifetime();
  function scopeKey(scope?: PageScope) {
    return JSON.stringify([
      scope?.session,
      scope?.workspace,
      scope?.capability,
      scope?.access,
    ]);
  }
  function BridgePageView() {
    const current = usePageGeneration();
    const data = useLoaderData({ strict: false }) as BridgePageData | undefined;
    const page = data?.generation === current ? data : undefined;
    useLayoutEffect(() => lifetime.commit(page), [page]);
    // Remount even stateful client layouts when the server reports a new
    // session or workspace on the same URL (including proxy rewrites).
    return page ? (
      <Fragment key={scopeKey(page.scope)}>
        {page.content as ReactNode}
      </Fragment>
    ) : null;
  }
  return {
    // Warm the route chunk only. A successful speculative loader can be
    // joined by a real navigation even before the first bridge view mounts.
    preload: false,
    gcTime: 0,
    preloadGcTime: 0,
    preloadStaleTime: 0,
    shouldReload: true,
    // Partition loads by validated search as well as the private lifetime.
    // Keep search out of the React key so filter changes preserve drafts.
    loaderDeps: (input?: { search: Record<string, unknown> }) => [
      lifetime.snapshot(),
      scopeKey(lifetime.shown()?.scope),
      searchIdentity(input?.search ?? {}),
    ],
    loader: {
      staleReloadMode: 'blocking' as const,
      handler: async ({
        location,
        abortController,
      }: {
        location: { href: string; pathname: string };
        abortController?: AbortController;
      }) => {
        const started = lifetime.snapshot();
        function emptyPage(): BridgePageData {
          return {
            generation: started,
            pattern: '',
            head: { meta: [], links: [] },
            html: {},
            body: {},
            content: null,
          };
        }
        if (lifetime.retiring()) return emptyPage();
        const checkCurrent = () => {
          if (
            started !== lifetime.snapshot() ||
            abortController?.signal.aborted
          )
            throw new DOMException('Page superseded', 'AbortError');
        };
        const data: unknown = await options.load(location.href);
        checkCurrent();
        if (isSessionExpiredPayload(data)) {
          const shown = lifetime.shown();
          // The page on screen (a refresh, or only its search params changed,
          // as forms that mirror fields into the URL do): keep it, and
          // everything typed in it. Never reload it by itself.
          if (shown && shown.pathname === location.pathname) {
            announceSessionExpired();
            return shown;
          }
          // A different page being entered holds nothing typed yet: reload it
          // once through sign-in (e.g. the invoice page right after a save).
          throw new BridgeSessionExpiredError({
            autoReload: true,
          });
        }
        if (!data) throw notFound();
        if (!isPageData(data)) refuseNonPage(data, location.href);
        // An abandoned sign-out can leave the same cookies in place.
        // Let the document proxy resolve the visit without reusing the tree.
        if (lifetime.wasRetired(data.scope)) return reloadPage(location.href);
        const page: BridgePageData = {
          ...(data as BridgePageData),
          pathname: location.pathname,
          generation: started,
        };
        // The next tree replaces the mounted one in a synchronous render; let
        // its pending chunks arrive first so mounted layouts never fall back.
        await settleServerContent(page.content, {
          signal: abortController?.signal,
        });
        checkCurrent();
        return page;
      },
    },
    head: ({ loaderData }: { loaderData?: BridgePageData }) =>
      loaderData?.generation === lifetime.snapshot() ? loaderData.head : {},
    component: BridgePageView,
    errorComponent: BridgeError,
  };
}

function isPageData(value: unknown): value is BridgePageData {
  return typeof value === 'object' && value !== null && 'html' in value;
}

function usePageGeneration() {
  const router = useRouter();
  const lifetime = pageLifetime();
  useLayoutEffect(() => lifetime.bind(router), [router, lifetime]);
  // Hydration must observe a retirement that happened before React mounted.
  return useSyncExternalStore(
    lifetime.subscribe,
    lifetime.snapshot,
    lifetime.snapshot
  );
}

/** Start shell carrying the matched page's root `<html>`/`<body>` attributes. */
export function BridgeDocument({ children }: { children: ReactNode }) {
  const matches = useMatches();
  const current = usePageGeneration();
  const loaded = matches
    .map<unknown>((match) => match.loaderData)
    .findLast(isPageData);
  const page = loaded?.generation === current ? loaded : undefined;
  return (
    <html lang="en" {...(page?.html ?? {})} suppressHydrationWarning>
      <head>{(!loaded || page) && <HeadContent />}</head>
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
