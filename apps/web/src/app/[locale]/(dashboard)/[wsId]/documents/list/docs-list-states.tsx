'use client';

import type { DocsFilter, DocsView } from '@tuturuuu/docs-core/list';
import {
  FileLock2,
  FilePlus,
  FileText,
  FileWarning,
  LogIn,
  Search,
  Users,
  Video,
  WifiOff,
} from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Empty } from '@tuturuuu/ui/empty';
import { LoadingRegion, Skeleton, SkeletonList } from '@tuturuuu/ui/skeleton';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { docsErrorDetail } from './error-reason';

/** A skeleton in the shape of the chosen layout, so nothing jumps on load. */
export function DocsListSkeleton({ view }: { view: DocsView }) {
  const t = useTranslations('docs-list');
  return (
    <LoadingRegion srLabel={t('loading')}>
      {view === 'grid' ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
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
  const t = useTranslations('docs-list');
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

const ERROR_ICONS = {
  offline: WifiOff,
  sign_in: LogIn,
  forbidden: FileLock2,
  not_found: FileWarning,
  rate_limited: FileWarning,
  server: FileWarning,
  unknown: FileWarning,
} as const;

/** Names the real failure, offers a retry and keeps a reportable reference. */
export function DocsErrorState({
  error,
  retrying,
  onRetry,
}: {
  error: unknown;
  retrying: boolean;
  onRetry: () => void;
}) {
  const t = useTranslations('docs-list');
  const { reason, reference } = docsErrorDetail(error);
  return (
    <Empty
      role="alert"
      icon={ERROR_ICONS[reason]}
      title={t(`error.${reason}_title`)}
      description={t(`error.${reason}_description`)}
      action={
        <div className="flex flex-col items-center gap-3">
          <Button variant="outline" disabled={retrying} onClick={onRetry}>
            {t('retry')}
          </Button>
          {reference && (
            <p className="font-mono text-muted-foreground text-xs">
              {reference}
            </p>
          )}
        </div>
      }
    />
  );
}
