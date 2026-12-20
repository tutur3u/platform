import type { AnyRouter } from '@tanstack/react-router';
import { onSessionEnding } from '@tuturuuu/utils/session-events';
import { appRelativePathname } from '../core/app-url';
import {
  isCapabilityParameter,
  PAGE_MUTATED,
  PERMISSIONS_CHANGED,
} from './page-events';
import type { BridgePageData } from './page-route';
import { announceSessionExpired } from './session-expired';

const LIFETIME = Symbol.for('tuturuuu.start-bridge.page-lifetime');

function segments(pathname: string) {
  const path = appRelativePathname(pathname, undefined);
  return path.split('/').filter(Boolean);
}

// The server matched the canonical workspace. The visible path can use its
// personal alias. Trust only the workspace position in the matched pattern.
function workspaceSegment(page: BridgePageData) {
  const path = segments(page.pathname ?? '');
  const offset = path[0] === 'en' || path[0] === 'vi' ? 1 : 0;
  const pattern = page.pattern.split('/').filter(Boolean);
  const index = pattern.indexOf('[wsId]');
  if (
    index < 0 ||
    pattern.slice(0, index).some((part, i) => part !== path[offset + i])
  )
    return;
  return { path, index: offset + index };
}

function createLifetime() {
  const routers = new Map<AnyRouter, { users: number; stop: () => void }>();
  const listeners = new Set<() => void>();
  let generation = 0;
  let retiring = 0;
  let retirement = 0;
  // This compares the last committed cookie/header label, not an actor ID.
  // Cookie rotation can change it for the same person. Another tab can
  // also retire a label this window has never seen.
  let lastSession: string | undefined;
  let retired = false;
  let shown: BridgePageData | undefined;
  let personal: string | undefined;

  function purge() {
    generation++;
    shown = undefined;
    personal = undefined;
    for (const router of routers.keys()) router.clearCache();
    for (const notify of listeners) notify();
  }
  function revalidate(event: Event) {
    if (routers.size || retired) event.preventDefault();
    // A regular save or refresh reconciles the existing tree. Unmounting
    // would discard drafts and replay effects that save on mount.
    if (event.type !== PAGE_MUTATED) purge();
    if (retired) return;
    for (const router of routers.keys()) void router.invalidate({ sync: true });
  }
  function retire() {
    // The notification may precede cookie deletion. Even overlapping resets
    // must replace active matches without refetching outgoing credentials.
    retirement++;
    retired = true;
    retiring++;
    purge();
    void Promise.allSettled(
      [...routers.keys()].map((router) => router.invalidate({ sync: true }))
    ).finally(() => {
      retiring--;
    });
  }

  if (typeof window !== 'undefined') {
    let channel: BroadcastChannel | undefined;
    try {
      channel = new window.BroadcastChannel('tuturuuu:bridge-session');
      channel.addEventListener('message', () => {
        retire();
        announceSessionExpired();
      });
    } catch {
      /* Cross-tab APIs can be unavailable on opaque origins. */
    }
    onSessionEnding(() => {
      retire();
      announceSessionExpired();
      try {
        channel?.postMessage(null);
      } catch {
        /* Local retirement still applies. */
      }
    });
    window.addEventListener(PAGE_MUTATED, revalidate);
    window.addEventListener(PERMISSIONS_CHANGED, revalidate);
    window.addEventListener('pagehide', (event) => {
      if (event.persisted) purge();
    });
    window.addEventListener('pageshow', (event) => {
      if (event.persisted) revalidate(event);
    });
  }

  function leavesWorkspace(page: BridgePageData, destination: string) {
    const workspace = page.scope?.workspace;
    if (!workspace || page.pathname === destination) return false;
    const position = workspaceSegment(page);
    if (!position) return true;
    const { path, index } = position;
    const next = segments(destination);
    const canonical = encodeURIComponent(workspace);
    const matches = (part?: string) =>
      part === canonical || (part === 'personal' && personal === workspace);
    return (
      !matches(path[index]) ||
      !matches(next[index]) ||
      path.slice(0, index).some((part, i) => part !== next[i])
    );
  }

  return {
    snapshot: () => generation,
    retiring: () => retiring > 0,
    retired: () => retired,
    retirement: () => retirement,
    wasRetired: (scope: BridgePageData['scope']) =>
      retired &&
      (!lastSession || !scope?.session || scope.session === lastSession),
    shown: () => shown,
    subscribe(notify: () => void) {
      listeners.add(notify);
      return () => {
        listeners.delete(notify);
      };
    },
    commit(page?: BridgePageData) {
      if (page?.generation !== generation || !page.pattern) return;
      if (lastSession !== page.scope?.session) personal = undefined;
      lastSession = page.scope?.session;
      retired = false;
      const position = workspaceSegment(page);
      if (
        position?.path[position.index] === 'personal' &&
        page.scope?.workspace
      )
        personal = page.scope.workspace;
      shown = page;
      return () => {
        if (shown === page) shown = undefined;
      };
    },
    bind(router: AnyRouter) {
      let entry = routers.get(router);
      if (!entry) {
        const stop = router.subscribe(
          'onBeforeLoad',
          ({ toLocation, fromLocation }) => {
            router.clearCache();
            if (!shown) return;
            const changed = fromLocation?.searchStr !== toLocation.searchStr;
            const capability =
              changed &&
              [fromLocation?.searchStr, toLocation.searchStr].some((search) =>
                [...new URLSearchParams(search).keys()].some(
                  isCapabilityParameter
                )
              );
            if (capability || leavesWorkspace(shown, toLocation.pathname))
              purge();
          }
        );
        entry = { users: 0, stop };
        routers.set(router, entry);
      }
      const registration = entry;
      registration.users++;
      return () => {
        if (--registration.users === 0) {
          registration.stop();
          routers.delete(router);
        }
      };
    },
  };
}

// Install at route creation, before the first loader. The document keeps
// the router bound even when neither index nor splat has a mounted view.
export function pageLifetime() {
  if (typeof window === 'undefined') return createLifetime();
  const browser = window as Window & {
    [LIFETIME]?: ReturnType<typeof createLifetime>;
  };
  return (browser[LIFETIME] ??= createLifetime());
}
