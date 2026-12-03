import { FilePlus, FileText, Search, Users, Video } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Empty } from '@tuturuuu/ui/empty';
import { LoadingRegion, Skeleton, SkeletonList } from '@tuturuuu/ui/skeleton';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import type { DocsFilter, DocsView } from '../_lib/document-list-view';

/** A skeleton in the shape of the chosen layout, so nothing jumps on load. */
export function DocsListSkeleton({ view }: { view: DocsView }) {
  const t = useTranslations('docs-app');
  return (
    <LoadingRegion srLabel={t('loading')}>
      {view === 'grid' ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {[0, 1, 2, 3].map((card) => (
            <Skeleton className="h-52" key={card} />
          ))}
        </div>
      ) : (
        <SkeletonList rows={6} withAvatar={false} />
      )}
    </LoadingRegion>
  );
}

const FILTER_ICONS = { mine: FileText, shared: Users, meetings: Video };

/**
 * Nothing to list: a first-run prompt, a search with no match, or a filter
 * that leaves nothing, each with its one next step. `searchMatched` says the
 * search found docs before the filter narrowed them away.
 */
export function DocsListEmpty({
  search,
  searchMatched,
  filter,
  createAction,
  onShowAll,
}: {
  search: string;
  searchMatched: boolean;
  filter: DocsFilter;
  createAction: ReactNode;
  onShowAll: () => void;
}) {
  const t = useTranslations('docs-home');
  const showAll = (
    <Button variant="outline" onClick={onShowAll}>
      {t('empty.show_all')}
    </Button>
  );
  if (search && filter !== 'all' && searchMatched)
    return (
      <Empty
        announce
        dashed
        icon={FILTER_ICONS[filter]}
        title={t('empty.filtered_search_title', { query: search })}
        action={showAll}
      />
    );
  if (search)
    return (
      <Empty
        announce
        dashed
        icon={Search}
        title={t('empty.search_title', { query: search })}
        description={t('empty.search_description')}
      />
    );
  if (filter !== 'all')
    return (
      <Empty
        announce
        dashed
        icon={FILTER_ICONS[filter]}
        title={t(`empty.${filter}_title`)}
        action={showAll}
      />
    );
  return (
    <Empty
      announce
      dashed
      headingLevel={2}
      icon={FilePlus}
      title={t('empty.first_title')}
      description={t('empty.first_description')}
      action={createAction}
    />
  );
}
