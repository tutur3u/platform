import type { WorldsTranslator } from '../../i18n/messages.ts';
import { matchesSearch } from '../../i18n/search.ts';
import { type WorldsSectionId, worldsSectionHref } from '../shell/paths.ts';

export type HubCapability =
  | 'ai'
  | 'boards'
  | 'live'
  | 'multiplayer'
  | 'preview'
  | 'simulations';

export type HubDestinationId = Exclude<WorldsSectionId, 'hub'>;

export type HubDestination = {
  id: HubDestinationId;
  href: string;
  capabilities: readonly HubCapability[];
};

export const HUB_DESTINATIONS: readonly HubDestination[] = [
  {
    id: 'explore',
    href: worldsSectionHref('explore'),
    capabilities: ['live', 'multiplayer'],
  },
  {
    id: 'mind',
    href: worldsSectionHref('mind'),
    capabilities: ['boards', 'ai'],
  },
  {
    id: 'labs',
    href: worldsSectionHref('labs'),
    capabilities: ['simulations', 'preview'],
  },
  {
    id: 'studio',
    href: worldsSectionHref('studio'),
    capabilities: ['ai', 'preview'],
  },
];

export type WorldsRecentKind = 'world' | 'board' | 'simulation';

export type WorldsRecentItem = {
  id: string;
  kind: WorldsRecentKind;
  title: string;
  href: string;
  /** ISO timestamp of the last visit, when known. */
  openedAt?: string;
};

export function filterHub(
  query: string,
  t: WorldsTranslator,
  recent: readonly WorldsRecentItem[]
) {
  return {
    destinations: HUB_DESTINATIONS.filter((destination) =>
      matchesSearch(
        query,
        t(`hub.destinations.${destination.id}.title`),
        t(`hub.destinations.${destination.id}.description`),
        t(`shell.tabs.${destination.id}`),
        ...destination.capabilities.map((capability) =>
          t(`hub.capabilities.${capability}`)
        )
      )
    ),
    recent: recent.filter((item) =>
      matchesSearch(query, item.title, t(`hub.recent.kinds.${item.kind}`))
    ),
  };
}
