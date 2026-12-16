'use client';

import type { TimelineSummary as Summary } from '@tuturuuu/internal-api/infrastructure';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { formatDuration } from '../feed-filters';

/** Medians within this of each other read as unchanged. */
const SAME_MEDIAN_MS = 15_000;

function Stat({
  label,
  value,
  note,
}: {
  label: string;
  value: ReactNode;
  note?: ReactNode;
}) {
  return (
    <div className="min-w-0 space-y-0.5">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="font-semibold text-xl tabular-nums">{value}</dd>
      {note && (
        <dd className="truncate text-muted-foreground text-xs">{note}</dd>
      )}
    </div>
  );
}

/** Four figures: deploys and failures today, in flight, commit to live. */
export function TimelineSummary({ summary }: { summary: Summary }) {
  const t = useTranslations('deployments.timeline.summary');
  const day = summary.medianDayMs;
  const week = summary.medianWeekMs;
  const delta =
    day === null || week === null
      ? null
      : Math.abs(day - week) <= SAME_MEDIAN_MS
        ? t('same_as_week')
        : day < week
          ? t('faster_than_week', { value: formatDuration(week - day) ?? '' })
          : t('slower_than_week', { value: formatDuration(day - week) ?? '' });
  return (
    <dl className="grid grid-cols-2 gap-4 rounded-2xl border bg-card px-4 py-3 shadow-sm md:grid-cols-4 md:px-5">
      <Stat label={t('deploys_day')} value={summary.deploysDay} />
      <Stat label={t('in_flight')} value={summary.inFlight} />
      <Stat
        label={t('failures_day')}
        value={summary.failuresDay}
        note={
          summary.failedApps.length > 0
            ? t('failing_now', { apps: summary.failedApps.join(', ') })
            : undefined
        }
      />
      <Stat
        label={t('median_to_live')}
        value={formatDuration(day) ?? t('no_data')}
        note={delta ?? undefined}
      />
    </dl>
  );
}
