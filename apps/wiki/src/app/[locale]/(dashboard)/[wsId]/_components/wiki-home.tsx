'use client';

import { useQuery } from '@tanstack/react-query';
import { BookOpen, Globe, Search } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Empty } from '@tuturuuu/ui/empty';
import { useDebounce } from '@tuturuuu/ui/hooks/use-debounce';
import { Input } from '@tuturuuu/ui/input';
import { LoadingRegion, Skeleton } from '@tuturuuu/ui/skeleton';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Link } from '@/i18n/routing';
import { siteHref } from '../-/site/_components/site-href';
import { NewSpaceDialog } from './new-space-dialog';
import { WikiPageList } from './wiki-page-list';
import { wikiClient, wikiKeys } from './wiki-queries';
import { WikiSearchResults } from './wiki-search-results';
import { WikiSpaceCard } from './wiki-space-card';

export function WikiHome({
  wsId,
  ws,
  canCreate,
  hasSite = false,
}: {
  wsId: string;
  ws: string;
  canCreate: boolean;
  /** The workspace has a website the viewer may manage. */
  hasSite?: boolean;
}) {
  const t = useTranslations('wiki.home');
  const [query, setQuery] = useState('');
  const [debounced] = useDebounce(query.trim(), 250);
  const client = wikiClient(wsId);
  const spaces = useQuery({
    queryKey: wikiKeys.spaces(wsId),
    queryFn: () => client.listSpaces().then((data) => data.spaces),
  });
  const recent = useQuery({
    queryKey: wikiKeys.recent(wsId),
    queryFn: () => client.recent().then((data) => data.pages),
  });
  const starred = useQuery({
    queryKey: wikiKeys.starred(wsId),
    queryFn: () => client.starred().then((data) => data.pages),
    enabled: canCreate,
  });

  return (
    <div className="mx-auto w-full max-w-6xl space-y-8 px-4 py-6 md:px-8">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="font-semibold text-2xl tracking-tight">{t('title')}</h1>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative sm:w-72">
            <Search
              aria-hidden
              className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              aria-label={t('search_label')}
              // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
              className="ps-9"
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('search_placeholder')}
              type="search"
              value={query}
            />
          </div>
          {hasSite && (
            <Button asChild variant="outline">
              <Link href={siteHref(ws).base}>
                <Globe aria-hidden />
                {t('website')}
              </Link>
            </Button>
          )}
          {canCreate && <NewSpaceDialog ws={ws} wsId={wsId} />}
        </div>
      </header>

      {debounced ? (
        <WikiSearchResults query={debounced} ws={ws} wsId={wsId} />
      ) : (
        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_18rem]">
          <section aria-labelledby="wiki-spaces-heading" className="space-y-3">
            <h2
              className="font-semibold text-base tracking-tight"
              id="wiki-spaces-heading"
            >
              {t('spaces')}
            </h2>
            {spaces.isPending ? (
              <LoadingRegion
                // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
                className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3"
                srLabel={t('loading_spaces')}
              >
                {[0, 1, 2].map((key) => (
                  // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
                  <Skeleton className="h-32 rounded-lg" key={key} />
                ))}
              </LoadingRegion>
            ) : spaces.isError ? (
              <p className="text-destructive text-sm" role="alert">
                {t('spaces_error')}
              </p>
            ) : spaces.data.length === 0 ? (
              <Empty
                dashed
                description={t('empty_description')}
                icon={BookOpen}
                title={t('empty_title')}
              />
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {spaces.data.map((space) => (
                  <WikiSpaceCard key={space.id} space={space} ws={ws} />
                ))}
              </div>
            )}
          </section>
          <aside className="space-y-6">
            {canCreate && (
              <WikiPageList
                emptyLabel={t('starred_empty')}
                heading={t('starred')}
                query={starred}
                ws={ws}
              />
            )}
            <WikiPageList
              emptyLabel={t('recent_empty')}
              heading={t('recent')}
              query={recent}
              ws={ws}
            />
          </aside>
        </div>
      )}
    </div>
  );
}
