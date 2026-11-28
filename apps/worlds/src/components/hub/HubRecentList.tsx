import { Empty } from '@tuturuuu/ui/empty';
import type { KeyboardEvent } from 'react';
import type { WorldsLocale, WorldsTranslator } from '../../i18n/messages.ts';
import {
  ExploreIcon,
  LabsIcon,
  MindIcon,
  RecentIcon,
  SearchIcon,
} from '../shell/icons.tsx';
import { withWorldsLocale } from '../shell/paths.ts';
import type { WorldsRecentItem, WorldsRecentKind } from './hub-model.ts';

const kindIcons = {
  world: ExploreIcon,
  board: MindIcon,
  simulation: LabsIcon,
} satisfies Record<WorldsRecentKind, unknown>;

/** Moves focus between the list's links with arrow, Home and End keys. */
export function handleRecentListKeyDown(event: KeyboardEvent<HTMLElement>) {
  const links = [
    ...event.currentTarget.querySelectorAll<HTMLAnchorElement>('a[href]'),
  ];
  const index = links.indexOf(document.activeElement as HTMLAnchorElement);
  if (index < 0) return;
  const target = {
    ArrowDown: Math.min(index + 1, links.length - 1),
    ArrowUp: Math.max(index - 1, 0),
    Home: 0,
    End: links.length - 1,
  }[event.key];
  if (target === undefined) return;
  event.preventDefault();
  links[target]?.focus();
}

type HubRecentListProps = {
  t: WorldsTranslator;
  locale: WorldsLocale;
  items: readonly WorldsRecentItem[];
  /** True when a search is hiding items that exist. */
  filtered: boolean;
};

export function HubRecentList({
  t,
  locale,
  items,
  filtered,
}: HubRecentListProps) {
  const formatter = new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeZone: 'UTC',
  });
  return (
    <section aria-labelledby="hub-recent-title" className="space-y-3">
      <h2
        id="hub-recent-title"
        className="font-semibold text-base tracking-tight"
      >
        {t('hub.recent.title')}
      </h2>
      {items.length === 0 ? (
        <Empty
          compact
          dashed
          icon={filtered ? SearchIcon : RecentIcon}
          title={filtered ? t('hub.no_results') : t('hub.recent.empty_title')}
          description={filtered ? undefined : t('hub.recent.empty_description')}
        />
      ) : (
        <ul
          className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card"
          onKeyDown={handleRecentListKeyDown}
        >
          {items.map((item) => {
            const Icon = kindIcons[item.kind];
            const opened = item.openedAt ? new Date(item.openedAt) : null;
            return (
              <li key={item.id}>
                <a
                  href={withWorldsLocale(item.href, locale)}
                  className="flex items-center gap-3 px-4 py-3 text-sm hover:bg-accent/50 focus-visible:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                >
                  <Icon className="size-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate font-medium">
                    {item.title}
                  </span>
                  <span className="shrink-0 text-muted-foreground text-xs">
                    {t(`hub.recent.kinds.${item.kind}`)}
                  </span>
                  {opened && !Number.isNaN(opened.getTime()) && (
                    <time
                      dateTime={item.openedAt}
                      className="hidden shrink-0 text-muted-foreground text-xs sm:inline"
                    >
                      {formatter.format(opened)}
                    </time>
                  )}
                </a>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
