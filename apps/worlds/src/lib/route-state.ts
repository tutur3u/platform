import { getRouteApi, useRouterState } from '@tanstack/react-router';
import { worldsSectionForPath } from '../components/shell/paths.ts';
import { resolveWorldsLocale, type WorldsLocale } from '../i18n/messages.ts';
import { WORLDS_BASE_PATH } from '../mount.ts';

export type WorldsSearch = { lang?: WorldsLocale };

/** Keeps only a supported `lang`, so unknown values fall back to English. */
export function validateWorldsSearch(
  search: Record<string, unknown>
): WorldsSearch {
  return search.lang === 'en' || search.lang === 'vi'
    ? { lang: search.lang }
    : {};
}

export function useWorldsLocale(): WorldsLocale {
  return useRouterState({
    select: ({ location }) => resolveWorldsLocale(location.search.lang),
  });
}

const rootRoute = getRouteApi('__root__');

export function useConsolidationEnabled(): boolean {
  return rootRoute.useRouteContext({
    select: (context) => context.consolidationEnabled === true,
  });
}

/** The leaf route's public path and search, for language links. */
export function useWorldsLocation() {
  return useRouterState({
    select: ({ location, matches }) => ({
      href: location.publicHref,
      fullPath: matches.at(-1)?.fullPath ?? '/',
    }),
  });
}

/**
 * The hub only exists with consolidation on; otherwise the root route shows
 * the Explore hall and the navigation marks Explore as active.
 */
export function worldsSectionForRoute(
  fullPath: string,
  consolidationEnabled: boolean
) {
  const section = worldsSectionForPath(`${WORLDS_BASE_PATH}${fullPath}`);
  return section === 'hub' && !consolidationEnabled ? 'explore' : section;
}
