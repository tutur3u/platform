'use client';

import {
  ChartColumn,
  CircleCheck,
  ClipboardCheck,
  Hourglass,
  ListChecks,
  Radio,
  Users,
} from '@tuturuuu/icons';
import { Badge } from '@tuturuuu/ui/badge';
import { ChartBars } from '@tuturuuu/ui/chart-bars';
import { Progress } from '@tuturuuu/ui/progress';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import {
  MEET_RESULT_GRADE_BUCKETS,
  type MeetManagerResults,
  type MeetResultsAttemptSummary,
  summarizeMeetResults,
} from '../lib/activity-results';
import { ActivityResultsReleaseButton } from './activity-results-release';

export function ResultsStat({
  icon,
  label,
  value,
  detail,
  progress,
}: {
  icon: ReactNode;
  label: string;
  value: string;
  detail?: string;
  progress?: number | null;
}) {
  return (
    <div className="grid content-start gap-2 rounded-xl border bg-card p-4">
      <span className="flex items-center gap-2 text-muted-foreground text-sm">
        {icon}
        {label}
      </span>
      <span className="font-semibold text-2xl tabular-nums tracking-tight">
        {value}
      </span>
      {progress != null && (
        <Progress aria-label={label} className="h-1.5" value={progress} />
      )}
      {detail && (
        <span className="text-muted-foreground text-xs">{detail}</span>
      )}
    </div>
  );
}

export function ResultsSection({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="grid gap-3 rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="font-semibold text-base">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

function AttemptStatus({ row }: { row: MeetResultsAttemptSummary }) {
  const t = useTranslations('meet.activity_results');
  if (row.status === 'live')
    return (
      <Badge size="sm" variant="secondary">
        <Radio />
        {t('status_live')}
      </Badge>
    );
  if (row.needsMarking)
    return (
      <Badge size="sm" variant="warning">
        <Hourglass />
        {t('to_mark', { count: row.needsMarking })}
      </Badge>
    );
  return (
    <Badge size="sm" variant="success">
      <CircleCheck />
      {row.status === 'released' ? t('status_released') : t('status_marked')}
    </Badge>
  );
}

const percent = (value: number | null) => (value === null ? '—' : `${value}%`);

export function ActivityResultsOverview({
  data,
  meetingId,
}: {
  data: MeetManagerResults;
  meetingId: string;
}) {
  const t = useTranslations('meet.activity_results');
  const overview = summarizeMeetResults(data);
  const graded = overview.learners.filter((row) => row.average !== null).length;

  return (
    <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <ResultsStat
          detail={t('participants_detail', { count: graded })}
          icon={<Users className="size-4" />}
          label={t('participants')}
          value={String(overview.participants)}
        />
        <ResultsStat
          detail={t('activities_detail', { count: overview.completed })}
          icon={<ListChecks className="size-4" />}
          label={t('activities')}
          value={String(overview.activities)}
        />
        <ResultsStat
          icon={<ClipboardCheck className="size-4" />}
          label={t('needs_marking')}
          value={String(overview.needsMarking)}
        />
        <ResultsStat
          icon={<ChartColumn className="size-4" />}
          label={t('average')}
          progress={overview.average}
          value={percent(overview.average)}
        />
      </div>
      <div className="grid gap-4 lg:grid-cols-[3fr_2fr]">
        <ResultsSection title={t('activity_log')}>
          <ul className="grid divide-y">
            {overview.attempts.map((row) => (
              <li
                className="grid grid-cols-[1fr_auto] items-center gap-3 py-3 first:pt-0 last:pb-0"
                key={row.attempt.id}
              >
                <div className="grid min-w-0 gap-1">
                  <span className="truncate font-medium text-sm">
                    {row.attempt.title}
                  </span>
                  <span className="text-muted-foreground text-xs">
                    {t(`kind.${row.attempt.activity_kind}`)} ·{' '}
                    {t('answered', { count: row.participants })}
                  </span>
                </div>
                <div className="grid justify-items-end gap-1.5">
                  <span className="font-semibold text-sm tabular-nums">
                    {percent(row.average)}
                  </span>
                  <AttemptStatus row={row} />
                  {row.status !== 'live' && (
                    <ActivityResultsReleaseButton
                      attempt={row.attempt}
                      meetingId={meetingId}
                    />
                  )}
                </div>
              </li>
            ))}
          </ul>
        </ResultsSection>
        <ResultsSection title={t('distribution')}>
          <ChartBars
            className="h-56"
            data={MEET_RESULT_GRADE_BUCKETS.map((bucket) => ({
              band: t(`bucket.${bucket}`),
              learners: overview.distribution[bucket],
            }))}
            label={t('distribution')}
            series={[
              {
                key: 'learners',
                label: t('participants'),
                color: 'var(--chart-2)',
              },
            ]}
            xKey="band"
          />
        </ResultsSection>
      </div>
    </>
  );
}
