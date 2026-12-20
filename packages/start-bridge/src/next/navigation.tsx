import {
  notFound as startNotFound,
  useLocation,
  useNavigate,
  useParams as useStartParams,
  useRouter as useStartRouter,
} from '@tanstack/react-router';
import { createServerOnlyFn } from '@tanstack/react-start';
import { createContext, useContext, useMemo } from 'react';
import { bridgeRedirect } from '../start/absolute-redirect';
import { appRelativePathname, withAppBase } from '../start/base-path';
import {
  rawSearchFromHref,
  rawSearchNavigationState,
  rawSearchPreloadState,
} from '../start/page-params';

export { RedirectType, unstable_rethrow } from '../rsc/navigation';

/** Logical App Router params supplied by a catch-all page view. */
export const BridgeParamsContext = createContext<Record<string, string>>({});

// Reads the bridge request store through its global Symbol so this client
// module never imports node:async_hooks.
const REQUEST_STORE = Symbol.for('tuturuuu.start-bridge.request-context');
type ObservedStore = {
  getStore():
    | { observeNavigation?: (href: string, r: unknown) => void }
    | undefined;
};

const observeRedirect = createServerOnlyFn(
  (href: string, response: unknown) => {
    const store = (globalThis as { [REQUEST_STORE]?: ObservedStore })[
      REQUEST_STORE
    ];
    store?.getStore()?.observeNavigation?.(href, response);
  }
);

export function redirect(href: string): never {
  const result = bridgeRedirect(href);
  try {
    observeRedirect(href, result);
  } catch {
    /* Diagnostic hooks cannot replace the owning redirect. */
  }
  throw result;
}
export function permanentRedirect(href: string): never {
  throw bridgeRedirect(href, 308);
}
export function notFound(): never {
  throw startNotFound();
}
/** App-relative pathname, as `next/navigation` reports under a basePath. */
export function usePathname() {
  const routerBasepath = useStartRouter().basepath;
  const pathname = useLocation({ select: (location) => location.pathname });
  return appRelativePathname(pathname, routerBasepath);
}
export function useSearchParams() {
  const search = useLocation({ select: (location) => location.searchStr });
  return useMemo(() => new URLSearchParams(search), [search]);
}
export function useParams<
  T extends Record<string, string | string[] | undefined> = Record<
    string,
    string | string[] | undefined
  >,
>(): T {
  const native = useStartParams({ strict: false });
  const logical = useContext(BridgeParamsContext);
  return { ...native, ...logical } as T;
}
export function useRouter() {
  const navigate = useNavigate();
  const router = useStartRouter();
  return useMemo(
    () => ({
      push: (href: string, options?: { scroll?: boolean }) => {
        const target = withAppBase(href);
        void navigate({
          href: target,
          state: rawSearchNavigationState(target) as never,
          resetScroll: options?.scroll !== false,
        });
      },
      replace: (href: string, options?: { scroll?: boolean }) => {
        const target = withAppBase(href);
        void navigate({
          href: target,
          state: rawSearchNavigationState(target) as never,
          replace: true,
          resetScroll: options?.scroll !== false,
        });
      },
      refresh: () => {
        void router.invalidate();
      },
      back: () => router.history.back(),
      forward: () => router.history.forward(),
      prefetch: (href: string) => {
        const target = withAppBase(href);
        const options = rawSearchFromHref(target)
          ? { href: target, state: rawSearchPreloadState(target) }
          : { to: href };
        void router.preloadRoute(
          options as Parameters<typeof router.preloadRoute>[0]
        );
      },
    }),
    [navigate, router]
  );
}
