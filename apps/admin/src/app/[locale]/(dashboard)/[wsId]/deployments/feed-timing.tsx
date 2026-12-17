'use client';

import type {
  DeploymentFeed,
  DeploymentRow,
} from '@tuturuuu/internal-api/infrastructure';
import { useFormatter, useNow, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import {
  feedRefetchInterval,
  formatDuration,
  LIVE_POLL_MS,
  staleAfterMs,
} from './feed-filters';

/** Seconds since `from`, ticking every second. */
export function Elapsed({ from }: { from: number }) {
  const now = useNow({ updateInterval: 1000 }).getTime();
  return (
    <span className="tabular-nums">
      {formatDuration(Math.max(0, now - from))}
    </span>
  );
}

function TimingFact({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0 space-y-0.5">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="text-sm tabular-nums">{children}</dd>
    </div>
  );
}

/** Trigger, start, finish and live-confirmation times of one row. */
export function FeedTiming({ row }: { row: DeploymentRow }) {
  const t = useTranslations('deployments.feed.timing');
  const format = useFormatter();
  const at = (value: number | null) =>
    value === null
      ? t('unknown')
      : format.dateTime(new Date(value), {
          dateStyle: 'medium',
          timeStyle: 'medium',
        });
  const triggered = row.triggeredAt ?? row.createdAt;
  return (
    <dl className="grid grid-cols-2 gap-3">
      <TimingFact label={t('triggered')}>{at(row.triggeredAt)}</TimingFact>
      <TimingFact label={t('started')}>{at(row.startedAt)}</TimingFact>
      <TimingFact label={t('finished')}>{at(row.finishedAt)}</TimingFact>
      <TimingFact label={t('duration')}>
        {row.status === 'queued' || row.status === 'building' ? (
          <Elapsed from={triggered} />
        ) : (
          (formatDuration(row.durationMs) ?? t('unknown'))
        )}
      </TimingFact>
      <TimingFact label={t('confirmed_live')}>
        {row.confirmedLiveAt === null
          ? t('not_confirmed')
          : at(row.confirmedLiveAt)}
      </TimingFact>
      {row.confirmedLiveAt !== null && (
        <TimingFact label={t('to_live')}>
          {formatDuration(row.confirmedLiveAt - triggered) ?? t('unknown')}
        </TimingFact>
      )}
    </dl>
  );
}

/**
 * How fresh the feed is and what it could not ingest: snapshot age (ticking),
 * provider deployments the coordinator never recorded, commits still waiting
 * for metadata, and the last source read error.
 */
export function FeedFreshness({
  feed,
  preview = false,
  failed = false,
}: {
  feed: DeploymentFeed;
  preview?: boolean;
  failed?: boolean;
}) {
  const t = useTranslations('deployments.feed.freshness');
  const now = useNow({ updateInterval: 1000 }).getTime();
  // The same clock and rule as the query's refetch interval.
  const polling = feedRefetchInterval(feed, now) === LIVE_POLL_MS;
  const generatedAt = Date.parse(feed.generatedAt);
  const age = Number.isNaN(generatedAt) ? null : Math.max(0, now - generatedAt);
  const stale = age === null || age > staleAfterMs(polling);
  const errors = Object.entries(feed.sourceErrors ?? {});
  const names = useTranslations('deployments.feed.sources');
  const incomplete = Object.entries(feed.sources)
    .filter(([, state]) => state === 'partial' || state === 'unavailable')
    .map(([provider]) => names(provider as keyof DeploymentFeed['sources']));
  const notes = [
    failed || feed.refreshFailed ? t('failed') : null,
    !preview && incomplete.length
      ? t('partial', { sources: incomplete.join(', ') })
      : null,
    stale ? t('stale') : null,
    feed.unrecorded > 0 ? t('unrecorded', { count: feed.unrecorded }) : null,
    feed.commitsPending > 0
      ? t('commits_pending', { count: feed.commitsPending })
      : null,
    ...errors.map(([source, error]) => t('source_error', { source, error })),
  ].filter((note): note is string => note !== null);

  return (
    <div
      role="status"
      aria-live="polite"
      className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs"
    >
      <span className="inline-flex items-center gap-1.5 text-muted-foreground">
        <span
          aria-hidden
          className={
            stale
              ? 'size-1.5 rounded-full bg-warning'
              : 'size-1.5 rounded-full bg-success motion-safe:animate-pulse'
          }
        />
        <span className="tabular-nums">
          {age === null
            ? t('unknown_age')
            : t('updated', { age: formatDuration(age) ?? '0s' })}
        </span>
        <span>
          {preview
            ? failed
              ? null
              : t('updating')
            : t(polling ? 'polling_live' : 'polling_idle')}
        </span>
      </span>
      {notes.map((note) => (
        <span key={note} className="text-warning">
          {note}
        </span>
      ))}
    </div>
  );
}
