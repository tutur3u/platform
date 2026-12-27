import { useRouterState } from '@tanstack/react-router';
import { isDefaultCollection } from '../../domain/templates';
import { settingsTab } from '../settings-navigation';

/**
 * The page to open in another project: the same one, without anything that belongs to this
 * project. An open record, chat or filter is left out, and a dataset only this project has
 * becomes the list of every record. An open settings page stays open.
 */
export function samePage(pathname: string, search: Record<string, unknown>) {
  const collection = /^\/c\/([^/]+)/.exec(pathname)?.[1];
  const page = pathname === '/' ? '/home' : collection && !isDefaultCollection(decodeURIComponent(collection)) ? '/explorer'
    // A source belongs to one project, so another one shows its own.
    : pathname.startsWith('/explorer/sources/') ? '/explorer/sources' : pathname;
  const tab = settingsTab(search.settingsTab);
  return tab ? `${page}?settingsTab=${tab}` : page;
}

export const useSamePage = () =>
  useRouterState({ select: ({ location }) => samePage(location.pathname, location.search as Record<string, unknown>) });
