'use client';

import { useQuery } from '@tanstack/react-query';
import {
  DEPLOYMENT_ROW_ENVIRONMENTS,
  DEPLOYMENT_ROW_STATUSES,
  DEPLOYMENT_SOURCES,
  type DeploymentFeed as Feed,
  getDeploymentFeed,
} from '@tuturuuu/internal-api/infrastructure';
import { Rocket, SearchX } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Empty } from '@tuturuuu/ui/empty';
import { FadeIn, LoadingRegion, Skeleton } from '@tuturuuu/ui/skeleton';
import { cn } from '@tuturuuu/utils/format';
import { useNow, useTranslations } from 'next-intl';
import {
  parseAsArrayOf,
  parseAsString,
  parseAsStringLiteral,
  useQueryStates,
} from 'nuqs';
import { useRef, useState } from 'react';
import {
  EMPTY_FILTERS,
  FEED_RANGES,
  type FeedFilters,
  feedRefetchInterval,
  feedView,
  LIVE_POLL_MS,
} from './feed-filters';
import { FeedPagination, PAGE_SIZES } from './feed-pagination';
import { FeedRow } from './feed-row';
import { FeedFreshness } from './feed-timing';
import { FeedToolbar } from './feed-toolbar';

const filterParsers = {
  cursor: parseAsString,
  limit: parseAsStringLiteral(PAGE_SIZES).withDefault('50'),
  q: parseAsString.withDefault(''),
  app: parseAsString,
  env: parseAsStringLiteral(DEPLOYMENT_ROW_ENVIRONMENTS),
  status: parseAsArrayOf(
    parseAsStringLiteral(DEPLOYMENT_ROW_STATUSES)
  ).withDefault([]),
  author: parseAsString,
  range: parseAsStringLiteral(FEED_RANGES).withDefault('all'),
};

function FeedSkeleton({ srLabel }: { srLabel: string }) {
  return (
    <LoadingRegion srLabel={srLabel}>
      <div className="divide-y overflow-hidden rounded-lg border bg-card">
        {Array.from({ length: 8 }, (_, index) => (
          <div
            key={index}
            className="grid grid-cols-1 gap-2 px-4 py-3 md:grid-cols-12 md:items-center md:px-5"
          >
            <Skeleton className="h-4 w-32 md:col-span-3" />
            <Skeleton className="h-4 w-20 md:col-span-2" />
            <Skeleton className="h-4 w-full md:col-span-5" />
            <Skeleton className="h-4 w-16 md:col-span-2 md:justify-self-end" />
          </div>
        ))}
      </div>
    </LoadingRegion>
  );
}

function SourceHealth({ feed }: { feed: Feed }) {
  const t = useTranslations('deployments.feed');
  return (
    <p className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground text-xs">
      {DEPLOYMENT_SOURCES.map((source) => {
        const state = feed.sources[source];
        return (
          <span key={source} className="inline-flex items-center gap-1.5">
            <span
              aria-hidden
              className={cn(
                'size-1.5 rounded-full',
                state === 'ok'
                  ? 'bg-success'
                  : state === 'partial'
                    ? 'bg-warning'
                    : state === 'unavailable'
                      ? 'bg-destructive'
                      : 'bg-muted-foreground/40'
              )}
            />
            {t('source_state', {
              source: t(`sources.${source}`),
              state: t(`source_states.${state}`),
            })}
          </span>
        );
      })}
    </p>
  );
}

export function DeploymentFeed({
  initial,
  viewer,
}: {
  initial?: Feed;
  viewer: string;
}) {
  const t = useTranslations('deployments.feed');
  const now = useNow({ updateInterval: 60_000 }).getTime();
  const [params, setParams] = useQueryStates(filterParsers, {
    shallow: true,
    throttleMs: 300,
  });
  const filters: FeedFilters = {
    ...EMPTY_FILTERS,
    q: params.q,
    app: params.app,
    environment: params.env,
    statuses: params.status,
    author: params.author,
    range: params.range,
  };
  const [expanded, setExpanded] = useState<string | null>(null);
  const listStart = useRef<HTMLDivElement>(null);
  const query = useQuery({
    queryKey: [
      'infrastructure',
      'deployment-feed',
      viewer,
      filters,
      params.limit,
      params.cursor,
    ],
    queryFn: () =>
      getDeploymentFeed(undefined, {
        limit: params.limit,
        ...(params.cursor && { cursor: params.cursor }),
        ...(filters.app && { app: filters.app }),
        ...(filters.environment && { env: filters.environment }),
        ...(filters.author && { author: filters.author }),
        q: filters.q.trim(),
        status: filters.statuses.join(','),
        range: filters.range,
      }),
    placeholderData: (previous) => previous,
    retry: false,
    staleTime: LIVE_POLL_MS,
    refetchInterval: (current) =>
      feedRefetchInterval(current.state.data, Date.now()),
  });
  const denied =
    query.error &&
    'status' in query.error &&
    [401, 403, 404].includes(Number(query.error.status));
  const preview =
    !denied &&
    !query.data &&
    !params.cursor &&
    params.limit === '50' &&
    !params.q &&
    !params.app &&
    !params.env &&
    !params.author &&
    !params.status.length &&
    params.range === 'all'
      ? initial
      : undefined;
  const data = denied ? undefined : (query.data ?? preview);
  const view = feedView(
    {
      data,
      error: query.error,
      isPending: query.isPending,
      isFetching: query.isFetching,
    },
    filters,
    now
  );
  const facets = data?.facets ?? { apps: [], authors: [] };

  const onChange = (patch: Partial<FeedFilters>) =>
    void setParams({
      cursor: null,
      ...('q' in patch ? { q: patch.q || null } : {}),
      ...('app' in patch ? { app: patch.app ?? null } : {}),
      ...('environment' in patch ? { env: patch.environment ?? null } : {}),
      ...('statuses' in patch
        ? { status: patch.statuses?.length ? patch.statuses : null }
        : {}),
      ...('author' in patch ? { author: patch.author ?? null } : {}),
      ...('range' in patch
        ? { range: patch.range === 'all' ? null : (patch.range ?? null) }
        : {}),
    });

  const toolbar = (
    <FeedToolbar
      filters={filters}
      apps={facets.apps}
      authors={facets.authors}
      refreshing={query.isFetching}
      onChange={onChange}
      onRefresh={() => void query.refetch()}
    />
  );

  switch (view.kind) {
    case 'loading':
      return (
        <div className="space-y-4" aria-busy="true">
          {toolbar}
          <FeedSkeleton srLabel={t('loading')} />
        </div>
      );
    case 'error':
      return (
        <div className="space-y-4">
          {toolbar}
          <div
            role="alert"
            className="space-y-3 rounded-lg border bg-card px-4 py-4 md:px-5"
          >
            <p className="text-sm">{t('load_error')}</p>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => void query.refetch()}
            >
              {t('retry')}
            </Button>
          </div>
        </div>
      );
    case 'empty':
      return (
        <div className="space-y-4">
          {toolbar}
          <FeedFreshness feed={view.feed} />
          <div className="rounded-lg border bg-card">
            <Empty
              icon={Rocket}
              title={t('empty_title')}
              description={t('empty_description')}
              announce
            />
          </div>
          <SourceHealth feed={view.feed} />
        </div>
      );
    case 'no_match':
      return (
        <div className="space-y-4">
          {toolbar}
          <FeedFreshness feed={view.feed} />
          <div className="rounded-lg border bg-card">
            <Empty
              icon={SearchX}
              title={t('no_match_title')}
              action={
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => onChange({ ...EMPTY_FILTERS, app: null })}
                >
                  {t('clear_filters')}
                </Button>
              }
              announce
            />
          </div>
          <SourceHealth feed={view.feed} />
        </div>
      );
    case 'ready':
      return (
        <div
          ref={listStart}
          tabIndex={-1}
          aria-busy={query.isFetching}
          className="space-y-4"
        >
          {toolbar}
          <FeedFreshness
            feed={view.feed}
            preview={Boolean(preview)}
            failed={query.isError}
          />
          <FadeIn>
            <ul
              aria-label={t('list_label')}
              aria-busy={view.refreshing}
              className="divide-y overflow-hidden rounded-lg border bg-card"
            >
              {view.rows.map((row) => (
                <FeedRow
                  key={row.id}
                  row={row}
                  expanded={expanded === row.id}
                  onToggle={() =>
                    setExpanded((current) =>
                      current === row.id ? null : row.id
                    )
                  }
                />
              ))}
            </ul>
          </FadeIn>
          {!preview && (
            <FeedPagination
              feed={view.feed}
              size={params.limit}
              disabled={query.isPlaceholderData}
              onPage={(cursor, limit) => {
                setExpanded(null);
                void setParams({ cursor, limit }, { history: 'push' });
                listStart.current?.scrollIntoView({ block: 'start' });
                listStart.current?.focus({ preventScroll: true });
              }}
            />
          )}
          {!preview && <SourceHealth feed={view.feed} />}
        </div>
      );
    default: {
      const exhaustive: never = view;
      return exhaustive;
    }
  }
}
