'use client';

import { useQuery } from '@tanstack/react-query';
import { Search } from '@tuturuuu/icons';
import { Empty } from '@tuturuuu/ui/empty';
import { LoadingRegion, SkeletonText } from '@tuturuuu/ui/skeleton';
import { Link } from '@/i18n/routing';
import { useTranslations } from 'next-intl';
import { wikiHref } from '../_lib/routes';
import { wikiClient, wikiKeys } from './wiki-queries';

export function WikiSearchResults({
  wsId,
  ws,
  query,
  space,
}: {
  wsId: string;
  ws: string;
  query: string;
  space?: string;
}) {
  const t = useTranslations('wiki.search');
  const results = useQuery({
    queryKey: wikiKeys.search(wsId, query, space),
    queryFn: () =>
      wikiClient(wsId)
        .search({ q: query, ...(space && { space }), limit: 30 })
        .then((data) => data.hits),
  });

  if (results.isPending)
    return (
      // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
      <LoadingRegion className="space-y-4" srLabel={t('searching')}>
        <SkeletonText lines={2} />
        <SkeletonText lines={2} />
      </LoadingRegion>
    );
  if (results.isError)
    return (
      <p className="text-destructive text-sm" role="alert">
        {t('error')}
      </p>
    );
  if (results.data.length === 0)
    return (
      <Empty
        announce
        description={t('empty_description')}
        icon={Search}
        title={t('empty_title', { query })}
      />
    );
  return (
    <section aria-label={t('results_label')}>
      <p className="mb-3 text-muted-foreground text-sm" role="status">
        {t('count', { count: results.data.length })}
      </p>
      <ul className="divide-y rounded-lg border bg-card">
        {results.data.map((hit) => (
          <li key={`${hit.space_slug}/${hit.path}`}>
            <Link
              className="block space-y-1 px-4 py-3 hover:bg-accent"
              href={wikiHref(ws).page(hit.space_slug, hit.path)}
            >
              <span className="flex items-baseline gap-2">
                <span className="font-medium">{hit.title}</span>
                <span className="truncate text-muted-foreground text-xs">
                  {hit.space_slug}/{hit.path}
                </span>
              </span>
              {hit.snippet && (
                <span className="line-clamp-2 block text-muted-foreground text-sm">
                  {hit.snippet}
                </span>
              )}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
