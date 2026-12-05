import { loadMeetPage } from './page-loader';

/**
 * The search params the Meet page model reads for a page it renders. UI state
 * kept in the URL, such as `settingsTab`, `settingsDialog` and `activitiesTab`,
 * is left out so toggling it keeps the same route match instead of loading the
 * page model again. A load mints a fresh call token, and a new token remounts
 * a live room into its prejoin screen.
 *
 * Paths that read every param (login, settings redirects) always redirect, so
 * they never stay on the same match long enough for a UI param to matter.
 */
export const MEET_MODEL_SEARCH_KEYS = ['page', 'pageSize', 'search'] as const;

export type MeetLoaderDeps = Partial<
  Record<(typeof MEET_MODEL_SEARCH_KEYS)[number], string>
>;

export function meetLoaderDeps(
  search: Record<string, unknown> | undefined
): MeetLoaderDeps {
  const deps: MeetLoaderDeps = {};
  for (const key of MEET_MODEL_SEARCH_KEYS) {
    const value = search?.[key];
    if (value === undefined || value === null || value === '') continue;
    deps[key] = typeof value === 'string' ? value : JSON.stringify(value);
  }
  return deps;
}

function loadKey(pathname: string, deps: MeetLoaderDeps) {
  return `${pathname}?${JSON.stringify(deps)}`;
}

type MeetPageRouter = {
  state: {
    resolvedLocation?: { pathname: string; search: Record<string, unknown> };
  };
};

let pageRouter: MeetPageRouter | undefined;

/** Reads resolvedLocation so an SSR hydration counts without an onResolved event. */
export function trackMeetPageLoads(router: MeetPageRouter) {
  pageRouter = router;
  return () => {
    if (pageRouter === router) pageRouter = undefined;
  };
}

function shouldReloadMeetPage({
  cause,
  deps,
  location,
}: {
  cause: 'enter' | 'stay' | 'preload';
  deps: MeetLoaderDeps;
  location: { pathname: string };
}) {
  const resolved = pageRouter?.state.resolvedLocation;
  if (cause !== 'stay' || !resolved) return undefined;
  const previous = loadKey(resolved.pathname, meetLoaderDeps(resolved.search));
  return previous === loadKey(location.pathname, deps) ? false : undefined;
}

/** Loader options shared by the Meet page routes. */
export const meetPageLoader = {
  loaderDeps: ({ search }: { search: Record<string, unknown> }) =>
    meetLoaderDeps(search),
  shouldReload: shouldReloadMeetPage,
  load: ({ location }: { location: { href: string } }) =>
    loadMeetPage({ data: { path: location.href } }),
};
