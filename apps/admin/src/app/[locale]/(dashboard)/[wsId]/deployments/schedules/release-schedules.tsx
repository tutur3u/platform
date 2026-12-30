'use client';

import { useQuery } from '@tanstack/react-query';
import {
  getReleaseSchedules,
  RELEASE_CHANNELS,
  RELEASE_SCHEDULE_SOURCES,
  RELEASE_SCHEDULE_STATUSES,
  type ReleaseSchedules as Schedules,
} from '@tuturuuu/internal-api/infrastructure';
import { CalendarClock, RefreshCw, SearchX, X } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Empty } from '@tuturuuu/ui/empty';
import { LoadingRegion, Skeleton } from '@tuturuuu/ui/skeleton';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { parseAsString, parseAsStringLiteral, useQueryStates } from 'nuqs';
import { FacetSelect } from '../timeline/timeline-toolbar';
import { filterRows } from './schedule-model';
import { SCHEDULE_COLUMNS, ScheduleRow, useReleaseTime } from './schedule-row';

const POLL_MS = 60_000;
const COLUMNS = ['app', 'next', 'last', 'live', 'status'] as const;
// Own names: the other views already use `app` and `status` in the address.
const filterParsers = {
  release_app: parseAsString,
  release_channel: parseAsStringLiteral(RELEASE_CHANNELS),
  release_status: parseAsStringLiteral(RELEASE_SCHEDULE_STATUSES),
};

function Sources({ data }: { data: Schedules }) {
  const t = useTranslations('deployments.schedules');
  const time = useReleaseTime(data.generatedAt);
  return (
    <ul
      aria-label={t('sources_label')}
      className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground text-xs"
    >
      {RELEASE_SCHEDULE_SOURCES.map((source) => {
        const { state, checkedAt } = data.sources[source];
        return (
          <li key={source}>
            {t(`sources.${source}`)}:{' '}
            {t(`source_states.${state}`, {
              time: checkedAt === null ? '' : time(checkedAt),
            })}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Every app's release schedule, next planned start first. What a job reported
 * and what people can get are separate columns. Read-only.
 */
export function ReleaseSchedules() {
  const t = useTranslations('deployments.schedules');
  const [filters, setFilters] = useQueryStates(filterParsers, {
    shallow: true,
  });
  const query = useQuery({
    queryKey: ['infrastructure', 'release-schedules'],
    queryFn: () => getReleaseSchedules(),
    refetchInterval: POLL_MS,
    staleTime: POLL_MS / 2,
    retry: false,
  });
  const { data } = query;

  if (!data)
    return query.isError ? (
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
    ) : (
      <LoadingRegion srLabel={t('loading')}>
        <div className="space-y-3">
          <Skeleton className="h-9 w-full sm:w-96" />
          {Array.from({ length: 6 }, (_, index) => (
            <Skeleton key={index} className="h-16 w-full" />
          ))}
        </div>
      </LoadingRegion>
    );

  const present = <T extends string>(
    all: readonly T[],
    of: (row: Schedules['rows'][number]) => T
  ) => {
    const seen = new Set(data.rows.map(of));
    return all.filter((value) => seen.has(value));
  };
  const rows = filterRows(data.rows, filters);
  const filtered = Object.values(filters).some(Boolean);
  const clear = () => void setFilters(null);

  return (
    <section aria-labelledby="release-schedules" className="space-y-4">
      <div className="space-y-1">
        <h2 id="release-schedules" className="font-semibold text-lg">
          {t('title')}
        </h2>
        <p className="text-muted-foreground text-sm">{t('description')}</p>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <FacetSelect
          value={filters.release_app}
          options={[...new Set(data.rows.map((row) => row.app))].sort((a, b) =>
            a.localeCompare(b)
          )}
          label={t('filters.app')}
          allLabel={t('filters.all_apps')}
          onChange={(release_app) => void setFilters({ release_app })}
        />
        <FacetSelect
          value={filters.release_channel}
          options={present(RELEASE_CHANNELS, (row) => row.channel)}
          optionLabel={(channel) => t(`channels.${channel}`)}
          label={t('filters.channel')}
          allLabel={t('filters.all_channels')}
          onChange={(release_channel) => void setFilters({ release_channel })}
        />
        <FacetSelect
          value={filters.release_status}
          options={present(RELEASE_SCHEDULE_STATUSES, (row) => row.status)}
          optionLabel={(status) => t(`statuses.${status}`)}
          label={t('filters.status')}
          allLabel={t('filters.all_statuses')}
          onChange={(release_status) => void setFilters({ release_status })}
        />
        {filtered && (
          <Button variant="ghost" size="sm" onClick={clear}>
            <X aria-hidden className="size-3.5" />
            {t('filters.clear')}
          </Button>
        )}
        <Button
          variant="ghost"
          size="sm"
          className="sm:ml-auto"
          onClick={() => void query.refetch()}
          disabled={query.isFetching}
          aria-label={t('refresh')}
        >
          <RefreshCw
            aria-hidden
            className={cn(
              'size-3.5',
              query.isFetching && 'motion-safe:animate-spin'
            )}
          />
        </Button>
      </div>
      <Sources data={data} />
      {query.isError && (
        <p role="alert" className="text-sm text-warning">
          {t('refresh_error')}
        </p>
      )}
      <div className="rounded-2xl border bg-card">
        {rows.length === 0 ? (
          <Empty
            icon={filtered ? SearchX : CalendarClock}
            title={t(filtered ? 'no_match' : 'empty')}
            action={
              filtered ? (
                <Button size="sm" variant="secondary" onClick={clear}>
                  {t('filters.clear')}
                </Button>
              ) : undefined
            }
            announce
          />
        ) : (
          <>
            <div
              aria-hidden
              className={cn(
                'hidden border-b px-4 py-3 font-medium text-muted-foreground text-xs',
                SCHEDULE_COLUMNS
              )}
            >
              {COLUMNS.map((column) => (
                <span key={column}>{t(`columns.${column}`)}</span>
              ))}
            </div>
            <ul aria-label={t('title')} className="divide-y">
              {rows.map((row) => (
                <ScheduleRow key={row.id} row={row} now={data.generatedAt} />
              ))}
            </ul>
          </>
        )}
      </div>
    </section>
  );
}
