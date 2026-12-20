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
import { onSessionEnding } from '@tuturuuu/utils/session-events';
import {
  Fragment,
  type ReactNode,
  useLayoutEffect,
  useSyncExternalStore,
} from 'react';
import { PAGE_MUTATED, PERMISSIONS_CHANGED } from './page-events';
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
    const target = new URL(withAppBase(href), window.location.origin);
    if (target.origin === window.location.origin)
      throw redirect({ href: target.href, reloadDocument: true });
  }
  throw new Error('The page request was refused');
}

export function createBridgePageRoute(options: BridgePageRouteOptions) {
  const { BridgeError } = createBridgeStatusComponents();
  // This closure belongs to the route. Only mounted clients write it. SSR
  // never shares the current session or page between requests.
  let shown: BridgePageData | undefined;
  let generation = 0;
  let retiring = false;
  const listeners = new Set<() => void>();
  const subscribe = (notify: () => void) => {
    listeners.add(notify);
    return () => {
      listeners.delete(notify);
    };
  };
  const snapshot = () => generation;
  function scopeKey(scope?: PageScope) {
    return JSON.stringify([scope?.session, scope?.workspace]);
  }
  function BridgePageView() {
    const router = useRouter();
    const data = useLoaderData({ strict: false }) as BridgePageData | undefined;
    const current = useSyncExternalStore(subscribe, snapshot, () => 0);
    const page = data?.generation === current ? data : undefined;

    useLayoutEffect(() => {
      shown = page;
      return () => {
        if (shown === page) shown = undefined;
      };
    }, [page]);
    useLayoutEffect(() => {
      function purge() {
        generation++;
        shown = undefined;
        router.clearCache();
        for (const notify of listeners) notify();
      }
      function revalidate() {
        purge();
        void router.invalidate({ sync: true });
      }
      // The ending event can precede cookie deletion. Never fetch back the
      // outgoing user's page while sign-out navigation is still pending.
      function retire() {
        purge();
        // Replace even the active match (including its head and document
        // attributes) without sending a request with the old credentials.
        retiring = true;
        void router.invalidate({ sync: true }).finally(() => {
          retiring = false;
        });
      }
      // Same-origin tabs can share the session. Broadcast only a reset,
      // never identity, route, credentials or page data.
      const channel =
        typeof window.BroadcastChannel === 'function'
          ? new window.BroadcastChannel('tuturuuu:bridge-session')
          : undefined;
      channel?.addEventListener('message', () => {
        retire();
        announceSessionExpired();
      });
      const stopEnding = onSessionEnding(() => {
        retire();
        channel?.postMessage(null);
      });
      const stopNavigation = router.subscribe(
        'onBeforeLoad',
        ({ toLocation }) => {
          // A preload cannot authorize a visit. Retire its flight as well as
          // settled data before the router plans the destination.
          router.clearCache();
          if (
            shown?.scope?.workspace &&
            shown.pathname !== toLocation.pathname
          ) {
            const previous = shown.pathname?.split('/') ?? [];
            const next = toLocation.pathname.split('/');
            const workspace = encodeURIComponent(shown.scope.workspace);
            const index = previous.indexOf(workspace);
            // An ambiguous segment (e.g. a mount also named for the workspace)
            // or a rewrite with no visible workspace must fail closed.
            if (
              index < 0 ||
              index !== previous.lastIndexOf(workspace) ||
              previous.slice(0, index + 1).some((part, i) => part !== next[i])
            )
              purge();
          }
        }
      );
      const restore = (event: PageTransitionEvent) => {
        if (event.persisted) revalidate();
      };
      const hide = (event: PageTransitionEvent) => {
        if (event.persisted) purge();
      };
      window.addEventListener(PAGE_MUTATED, revalidate);
      window.addEventListener(PERMISSIONS_CHANGED, revalidate);
      window.addEventListener('pagehide', hide);
      window.addEventListener('pageshow', restore);
      return () => {
        stopNavigation();
        stopEnding();
        channel?.close();
        window.removeEventListener(PAGE_MUTATED, revalidate);
        window.removeEventListener(PERMISSIONS_CHANGED, revalidate);
        window.removeEventListener('pagehide', hide);
        window.removeEventListener('pageshow', restore);
      };
    }, [router]);
    // Remount even stateful client layouts when the server reports a new
    // session or workspace on the same URL (including proxy rewrites).
    return page ? (
      <Fragment key={scopeKey(page.scope)}>
        {page.content as ReactNode}
      </Fragment>
    ) : null;
  }
  return {
    gcTime: 0,
    preloadGcTime: 0,
    preloadStaleTime: 0,
    shouldReload: true,
    // Partition loads by validated search as well as the private lifetime.
    // Keep search out of the React key so filter changes preserve drafts.
    loaderDeps: (input?: { search: Record<string, unknown> }) => [
      generation,
      scopeKey(shown?.scope),
      searchIdentity(input?.search ?? {}),
    ],
    loader: {
      staleReloadMode: 'blocking' as const,
      handler: async ({
        location,
        abortController,
        cause,
      }: {
        location: { href: string; pathname: string };
        abortController?: AbortController;
        cause?: 'enter' | 'stay' | 'preload';
      }) => {
        const started = generation;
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
        if (retiring) return emptyPage();
        const checkCurrent = () => {
          if (started !== generation || abortController?.signal.aborted)
            throw new DOMException('Page superseded', 'AbortError');
        };
        const data: unknown = await options.load(location.href);
        checkCurrent();
        if (isSessionExpiredPayload(data)) {
          // The page on screen (a refresh, or only its search params changed,
          // as forms that mirror fields into the URL do): keep it, and
          // everything typed in it. Never reload it by itself.
          if (
            cause !== 'preload' &&
            shown &&
            shown.pathname === location.pathname
          ) {
            announceSessionExpired();
            return shown;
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
          generation: started,
        };
        // The next tree replaces the mounted one in a synchronous render; let
        // its pending chunks arrive first so mounted layouts never fall back.
        await settleServerContent(page.content, {
          signal: abortController?.signal,
        });
        checkCurrent();
        // Speculation can warm modules and styles, but never retain an RSC
        // tree or head under a predicted identity/workspace. The navigation
        // requests its own authorized result, even for a settled preload.
        return cause === 'preload' ? emptyPage() : page;
      },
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
