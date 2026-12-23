import type { NavLink } from '@tuturuuu/ui/custom/navigation';
import { supportedLocales } from '@/i18n/routing';

export function getNavigationChildCount(link: NavLink | null | undefined) {
  return link?.children?.filter(Boolean).length ?? 0;
}

export function hasMultipleNavigationChildren(
  link: NavLink | null | undefined
) {
  return getNavigationChildCount(link) > 1;
}

export function getNavigationLinksSignature(links: (NavLink | null)[]): string {
  return links
    .map((link) => {
      if (!link) return 'separator';

      return [
        link.id ?? '',
        link.href ?? '',
        link.title,
        link.children ? getNavigationLinksSignature(link.children) : '',
        link.preferenceArchivedItems
          ?.map((item) => item.id ?? item.title)
          .join(',') ?? '',
      ].join(':');
    })
    .join('|');
}

export function getNavigationStateSignature(state: {
  currentLinks: (NavLink | null)[];
  history: (NavLink | null)[][];
  titleHistory: string[];
  direction: 'forward' | 'backward';
}) {
  return [
    getNavigationLinksSignature(state.currentLinks),
    state.history.map(getNavigationLinksSignature).join('>'),
    state.titleHistory.join('>'),
    state.direction,
  ].join('::');
}

/** Whether a path in the `[wsId]` layout is the workspace's own Home. */
export function isWorkspaceHomePath(pathname: string) {
  const segments = pathname.split('/').filter(Boolean);
  const [first = ''] = segments;
  if ((supportedLocales as readonly string[]).includes(first)) segments.shift();
  return segments.length === 1;
}
