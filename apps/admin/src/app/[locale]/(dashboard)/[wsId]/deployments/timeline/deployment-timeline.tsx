'use client';

import { useInfiniteQuery } from '@tanstack/react-query';
import {
  type DeploymentTimelinePage,
  getDeploymentTimeline,
  TIMELINE_STATUS_FILTERS,
} from '@tuturuuu/internal-api/infrastructure';
import { History, Rocket, SearchX } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Empty } from '@tuturuuu/ui/empty';
import { LoadingRegion, Skeleton } from '@tuturuuu/ui/skeleton';
import { useFormatter, useTranslations } from 'next-intl';
import {
  parseAsArrayOf,
  parseAsString,
  parseAsStringLiteral,
  useQueryStates,
} from 'nuqs';
import { useCallback, useState } from 'react';
import { NowStrip } from './now-strip';
import {
  EMPTY_TIMELINE_FILTERS,
  TIMELINE_LIVE_POLL_MS,
  TIMELINE_PAGE_SIZE,
  canAutoLoad,
  type TimelineFilters,
  timelineRefetchInterval,
  timelineView,
} from './timeline-model';
import { TimelineGroup } from './timeline-group';
import { TimelineSummary } from './timeline-summary';
import { TimelineToolbar } from './timeline-toolbar';

const filterParsers = {
  q: parseAsString.withDefault(''),
  app: parseAsString,
  status: parseAsArrayOf(
    parseAsStringLiteral(TIMELINE_STATUS_FILTERS)
  ).withDefault([]),
  author: parseAsString,
};

function TimelineSkeleton({ srLabel }: { srLabel: string }) {
  return (
    <LoadingRegion srLabel={srLabel}>
      <div className="space-y-3">
        <Skeleton className="h-20 w-full" />
        {Array.from({ length: 4 }, (_, index) => (
          <Skeleton key={index} className="h-12 w-full" />
        ))}
      </div>
    </LoadingRegion>
  );
}

const authorsOf = (pages: DeploymentTimelinePage[]) =>
  [
    ...new Set(
      pages.flatMap((page) =>
        page.groups.flatMap((group) =>
          group.commits.flatMap((commit) =>
            commit.author ? [commit.author.login] : []
          )
        )
      )
    ),
  ].sort();

/**
 * What each production lane serves and builds now, then the commit history
 * grouped by hour, newest first, loading older hours as the viewer scrolls.
 * Read-only for every viewer.
 */
export function DeploymentTimeline() {
  const t = useTranslations('deployments.timeline');
  const format = useFormatter();
  const [params, setParams] = useQueryStates(filterParsers, {
    shallow: true,
    throttleMs: 300,
  });
  const filters: TimelineFilters = { ...EMPTY_TIMELINE_FILTERS, ...params };
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const query = useInfiniteQuery({
    queryKey: ['infrastructure', 'deployment-timeline', filters],
    queryFn: ({ pageParam }) =>
      getDeploymentTimeline({
        cursor: pageParam,
        limit: TIMELINE_PAGE_SIZE,
        app: filters.app,
        status: filters.status,
        author: filters.author,
        q: filters.q.trim() || null,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    retry: false,
    staleTime: TIMELINE_LIVE_POLL_MS,
    placeholderData: (previous) => previous,
    refetchInterval: (current) =>
      timelineRefetchInterval(current.state.data?.pages[0]),
  });
  const view = timelineView(query, filters);

  const onChange = (patch: Partial<TimelineFilters>) =>
    void setParams({
      ...('q' in patch ? { q: patch.q || null } : {}),
      ...('app' in patch ? { app: patch.app ?? null } : {}),
      ...('author' in patch ? { author: patch.author ?? null } : {}),
      ...('status' in patch
        ? { status: patch.status?.length ? patch.status : null }
        : {}),
    });

  const canLoadMore = view.kind === 'ready' && view.hasMore;
  const autoLoad = canAutoLoad(view);
  const { fetchNextPage } = query;
  // Prefetch the next hours well before the end of the list comes into view.
  // The callback changes only when auto-loading turns on or off, so a render
  // never re-arms the observer while a read runs or after one failed.
  const sentinel = useCallback(
    (node: HTMLLIElement | null) => {
      if (!node || !autoLoad || typeof IntersectionObserver === 'undefined')
        return;
      const observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            observer.disconnect();
            void fetchNextPage();
          }
        },
        { rootMargin: '1200px 0px' }
      );
      observer.observe(node);
      return () => observer.disconnect();
    },
    [autoLoad, fetchNextPage]
  );

  let lastDay: string | null = null;
  const head =
    view.kind === 'loading' || view.kind === 'error' ? null : view.head;
  const toolbar = (
    <TimelineToolbar
      filters={filters}
      apps={head?.lanes.map((lane) => lane.app) ?? []}
      authors={view.kind === 'ready' ? authorsOf(view.pages) : []}
      refreshing={query.isFetching}
      onChange={onChange}
      onRefresh={() => void query.refetch()}
    />
  );

  if (view.kind === 'loading')
    return <TimelineSkeleton srLabel={t('loading')} />;
  if (view.kind === 'error')
    return (
      <div role="alert" className="space-y-3 rounded-2xl border bg-card p-4">
        <p className="text-sm">{t('load_error')}</p>
        <Button
          size="sm"
          variant="secondary"
          onClick={() => void query.refetch()}
        >
          {t('retry')}
        </Button>
      </div>
    );

  return (
    <div className="space-y-6">
      <TimelineSummary summary={view.head.summary} />
      <NowStrip
        lanes={view.head.lanes}
        onPickApp={(app) => onChange({ app })}
      />
      <section aria-labelledby="timeline-history" className="space-y-3">
        <h2 id="timeline-history" className="font-semibold text-lg">
          {t('history.title')}
        </h2>
        {toolbar}
        {view.kind === 'empty' && (
          <div className="rounded-2xl border bg-card">
            <Empty icon={Rocket} title={t('history.empty')} announce />
          </div>
        )}
        {view.kind === 'no_match' && (
          <div className="rounded-2xl border bg-card">
            <Empty
              icon={SearchX}
              title={t('history.no_match')}
              action={
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => onChange(EMPTY_TIMELINE_FILTERS)}
                >
                  {t('filters.clear')}
                </Button>
              }
              announce
            />
          </div>
        )}
        {view.kind === 'ready' && (
          <ol
            aria-busy={view.refreshing || view.loadingMore}
            aria-label={t('history.list_label')}
            className="space-y-3"
          >
            {view.pages.flatMap((page, pageIndex) =>
              page.groups.flatMap((group, index) => {
                const day = format.dateTime(new Date(group.at), {
                  dateStyle: 'full',
                });
                const first = pageIndex === 0 && index === 0;
                const items = [];
                if (day !== lastDay) {
                  lastDay = day;
                  items.push(
                    <li key={`day-${group.id}`} className="pt-2">
                      <h3 className="font-medium text-muted-foreground text-sm">
                        {day}
                      </h3>
                    </li>
                  );
                }
                items.push(
                  <TimelineGroup
                    key={group.id}
                    group={group}
                    expanded={toggled[group.id] ?? first}
                    onToggle={() =>
                      setToggled((current) => ({
                        ...current,
                        [group.id]: !(current[group.id] ?? first),
                      }))
                    }
                  />
                );
                return items;
              })
            )}
            {canLoadMore ? (
              <li
                ref={sentinel}
                className="flex flex-col items-center gap-2 py-2"
              >
                {view.loadMoreFailed && (
                  <p role="alert" className="text-muted-foreground text-xs">
                    {t('history.load_more_error')}
                  </p>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void fetchNextPage()}
                  disabled={view.loadingMore}
                >
                  {view.loadingMore ? (
                    <>
                      <span className="sr-only">
                        {t('history.loading_more')}
                      </span>
                      <Skeleton className="h-4 w-24" />
                    </>
                  ) : view.loadMoreFailed ? (
                    t('retry')
                  ) : (
                    t('history.load_more')
                  )}
                </Button>
              </li>
            ) : (
              <li className="flex items-center justify-center gap-2 py-3 text-muted-foreground text-xs">
                <History aria-hidden className="size-3.5" />
                {view.head.retainedFrom === null
                  ? t('history.retained_start')
                  : t('history.retained_from', {
                      time: format.dateTime(new Date(view.head.retainedFrom), {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                      }),
                    })}
              </li>
            )}
          </ol>
        )}
      </section>
    </div>
  );
}
