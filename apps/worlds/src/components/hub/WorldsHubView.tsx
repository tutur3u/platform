import { Input } from '@tuturuuu/ui/input';
import { useId, useRef, useState } from 'react';
import {
  createWorldsTranslator,
  type WorldsLocale,
} from '../../i18n/messages.ts';
import { CloseIcon, SearchIcon } from '../shell/icons.tsx';
import { useSlashFocus } from '../shell/use-slash-focus.ts';
import { HubDestinationCard } from './HubDestinationCard.tsx';
import { HubRecentList } from './HubRecentList.tsx';
import { filterHub, type WorldsRecentItem } from './hub-model.ts';

export type WorldsHubViewProps = {
  locale: WorldsLocale;
  recentItems?: readonly WorldsRecentItem[];
  initialQuery?: string;
};

export function WorldsHubView({
  locale,
  recentItems = [],
  initialQuery = '',
}: WorldsHubViewProps) {
  const t = createWorldsTranslator(locale);
  const [query, setQuery] = useState(initialQuery);
  const searchId = useId();
  const search = useRef<HTMLInputElement>(null);
  useSlashFocus(search);
  const { destinations, recent } = filterHub(query, t, recentItems);
  const searching = query.trim() !== '';

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <h1 className="font-semibold text-2xl tracking-tight">
          {t('hub.title')}
        </h1>
        <div role="search" className="relative w-full md:w-96">
          <label htmlFor={searchId} className="sr-only">
            {t('hub.search_label')}
          </label>
          <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            ref={search}
            id={searchId}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setQuery('');
            }}
            placeholder={t('shell.search_placeholder')}
            autoComplete="off"
            className="pr-9 pl-9"
          />
          {searching && (
            <button
              type="button"
              aria-label={t('common.clear_search')}
              onClick={() => setQuery('')}
              className="absolute top-1/2 right-1.5 inline-flex size-7 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <CloseIcon className="size-3.5" />
            </button>
          )}
        </div>
      </div>

      <section aria-labelledby="hub-destinations-title" className="space-y-3">
        <h2 id="hub-destinations-title" className="sr-only">
          {t('hub.destinations_label')}
        </h2>
        {destinations.length > 0 ? (
          <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {destinations.map((destination) => (
              <li key={destination.id}>
                <HubDestinationCard
                  destination={destination}
                  t={t}
                  locale={locale}
                />
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground text-sm" role="status">
            {t('hub.no_results')}
          </p>
        )}
      </section>

      <HubRecentList
        t={t}
        locale={locale}
        items={recent}
        filtered={searching && recentItems.length > 0}
      />
    </div>
  );
}
