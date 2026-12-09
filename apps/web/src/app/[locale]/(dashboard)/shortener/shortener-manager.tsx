'use client';

import { Link2, Plus, Search } from '@tuturuuu/icons';
import type { ShortenerLinkPage } from '@tuturuuu/internal-api/shortener-manager';
import { Button } from '@tuturuuu/ui/button';
import { Empty } from '@tuturuuu/ui/empty';
import { useDebounce } from '@tuturuuu/ui/hooks/use-debounce';
import { Input } from '@tuturuuu/ui/input';
import { FadeIn, LoadingRegion, SkeletonListRow } from '@tuturuuu/ui/skeleton';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { LinkFormDialog } from './link-form-dialog';
import { LinkRow } from './link-row';
import { useShortenerLinks } from './use-shortener-links';

export function ShortenerManager({
  initialPage,
}: {
  initialPage: ShortenerLinkPage;
}) {
  const t = useTranslations('shortener-manager');
  const [searchInput, setSearchInput] = useState('');
  const [search] = useDebounce(searchInput.trim().slice(0, 100), 300);
  const [creating, setCreating] = useState(false);
  const query = useShortenerLinks(search, initialPage);

  return (
    <div className="mx-auto w-full max-w-4xl space-y-6 px-4 py-6 md:px-10 md:py-10">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-semibold text-2xl tracking-tight">{t('title')}</h1>
        <Button onClick={() => setCreating(true)}>
          <Plus className="size-4" />
          {t('new_link')}
        </Button>
      </header>

      <div className="relative">
        <Search
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <Input
          type="search"
          value={searchInput}
          className="pl-9"
          maxLength={100}
          placeholder={t('placeholders.search')}
          aria-label={t('search_label')}
          onChange={(event) => setSearchInput(event.target.value)}
        />
      </div>

      <section
        className="rounded-lg border bg-card"
        aria-busy={query.status === 'pending'}
      >
        {(() => {
          switch (query.status) {
            case 'pending':
              return (
                <LoadingRegion srLabel={t('loading')}>
                  <SkeletonListRow withAvatar={false} withTrailing />
                  <SkeletonListRow withAvatar={false} withTrailing />
                  <SkeletonListRow withAvatar={false} withTrailing />
                </LoadingRegion>
              );
            case 'error':
              return (
                <Empty
                  compact
                  title={t('errors.unavailable')}
                  action={
                    <Button variant="outline" onClick={() => query.refetch()}>
                      {t('retry')}
                    </Button>
                  }
                />
              );
            case 'success': {
              const links = query.data.pages.flatMap((page) => page.links);
              if (links.length === 0)
                return (
                  <Empty
                    compact
                    icon={Link2}
                    title={search ? t('empty_search') : t('empty')}
                    description={search ? undefined : t('empty_description')}
                  />
                );
              return (
                <FadeIn>
                  <ul className="divide-y divide-border">
                    {links.map((link) => (
                      <LinkRow key={link.id} link={link} />
                    ))}
                  </ul>
                </FadeIn>
              );
            }
            default: {
              const exhaustive: never = query;
              return exhaustive;
            }
          }
        })()}
      </section>

      {query.hasNextPage && (
        <div className="flex justify-center">
          <Button
            variant="outline"
            disabled={query.isFetchingNextPage}
            onClick={() => query.fetchNextPage()}
          >
            {t('load_more')}
          </Button>
        </div>
      )}

      {creating && (
        <LinkFormDialog
          mode={{ kind: 'create' }}
          open
          onOpenChange={setCreating}
        />
      )}
    </div>
  );
}
