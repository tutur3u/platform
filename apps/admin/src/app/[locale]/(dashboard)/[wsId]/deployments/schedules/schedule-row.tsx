'use client';

import type {
  ReleaseScheduleRow,
  ReleaseScheduleStatus,
} from '@tuturuuu/internal-api/infrastructure';
import {
  Check,
  CircleDashed,
  Hand,
  Hourglass,
  LoaderCircle,
  type LucideIcon,
  Pause,
  SkipForward,
  X,
} from '@tuturuuu/icons';
import { cn } from '@tuturuuu/utils/format';
import { useFormatter, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { shortSha } from '../feed-filters';
import {
  isUnread,
  nextOf,
  RELEASE_TIME_ZONE,
  rhythmOf,
  SCHEDULE_TONE,
  sameDay,
  type Tone,
} from './schedule-model';

const TONE: Record<Tone, string> = {
  success: 'border-success/20 bg-success/10 text-success',
  info: 'border-info/20 bg-info/10 text-info',
  warning: 'border-warning/20 bg-warning/10 text-warning',
  danger: 'border-destructive/20 bg-destructive/10 text-dynamic-red',
  muted: 'border-border bg-secondary text-muted-foreground',
};
const ICON: Record<ReleaseScheduleStatus, LucideIcon> = {
  on_schedule: Check,
  running: LoaderCircle,
  failed: X,
  missed: X,
  late: Hourglass,
  skipped: SkipForward,
  blocked: Hourglass,
  off: Pause,
  by_hand: Hand,
  no_timer: Hand,
  elsewhere: CircleDashed,
  not_released: CircleDashed,
  unknown: CircleDashed,
};

export const SCHEDULE_COLUMNS =
  'lg:grid lg:grid-cols-[1.2fr_1fr_1fr_1.2fr_1.5fr] lg:gap-4';

function StatusChip({ status }: { status: ReleaseScheduleStatus }) {
  const t = useTranslations('deployments.schedules.statuses');
  const Icon = ICON[status];
  return (
    <span
      className={cn(
        'inline-flex h-6 w-fit items-center gap-1.5 rounded-full border px-2 font-medium text-xs',
        TONE[SCHEDULE_TONE[status]]
      )}
    >
      <Icon aria-hidden className="size-3 shrink-0" />
      {t(status)}
    </span>
  );
}

/** A cell that carries its own heading where the column headings are hidden. */
function Cell({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid min-w-0 grid-cols-[7rem_1fr] gap-2 lg:block">
      <dt className="text-muted-foreground text-xs leading-5 lg:sr-only">
        {label}
      </dt>
      <dd className="min-w-0 space-y-0.5 text-sm">{children}</dd>
    </div>
  );
}

const Small = ({ children }: { children: ReactNode }) => (
  <p className="text-muted-foreground text-xs">{children}</p>
);

function EvidenceLink({ href, children }: { href: string; children: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="rounded-sm text-foreground text-xs underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {children}
    </a>
  );
}

/** Times in Vietnam, with "today" spelled out. */
export function useReleaseTime(now: number) {
  const t = useTranslations('deployments.schedules');
  const format = useFormatter();
  return (at: number) => {
    const time = format.dateTime(new Date(at), {
      timeZone: RELEASE_TIME_ZONE,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    if (sameDay(at, now)) return t('today', { time });
    const date = format.dateTime(new Date(at), {
      timeZone: RELEASE_TIME_ZONE,
      day: 'numeric',
      month: 'short',
      ...(now - at > 300 * 86_400_000 ? { year: 'numeric' } : {}),
    });
    return t('on_date', { date, time });
  };
}

export function ScheduleRow({
  row,
  now,
}: {
  row: ReleaseScheduleRow;
  now: number;
}) {
  const t = useTranslations('deployments.schedules');
  const time = useReleaseTime(now);
  const next = nextOf(row);
  const rhythm = row.cron ? rhythmOf(row.cron) : null;
  const rhythmText = rhythm
    ? rhythm.kind === 'every_minutes'
      ? t('rhythm.every_minutes', { minutes: rhythm.minutes })
      : rhythm.kind === 'hourly'
        ? t('rhythm.hourly', { minute: rhythm.minute })
        : rhythm.kind === 'every_hours'
          ? t('rhythm.every_hours', { hours: rhythm.hours })
          : rhythm.kind === 'per_day'
            ? t('rhythm.per_day', { count: rhythm.count })
            : rhythm.kind === 'daily'
              ? t('rhythm.daily')
              : t('rhythm.custom', { cron: rhythm.cron })
    : t(row.status === 'unknown' ? 'rhythm.unknown' : 'rhythm.none');
  const [lead, ...others] = row.packages;
  const lastText = row.last
    ? time(row.last.at)
    : t(isUnread(row) ? 'unknown' : 'none');

  return (
    <li className="px-4 py-4">
      <dl className={cn('space-y-2 lg:space-y-0', SCHEDULE_COLUMNS)}>
        <Cell label={t('columns.app')}>
          <p className="font-semibold">{row.app}</p>
          <Small>
            {t(`channels.${row.channel}`)}
            {row.platform && <> · {t(`platforms.${row.platform}`)}</>}
          </Small>
        </Cell>
        <Cell label={t('columns.next')}>
          <p className="font-medium tabular-nums">
            {next === 'planned' && row.nextAt !== null
              ? time(row.nextAt)
              : t(next === 'unknown' ? 'unknown' : 'none')}
          </p>
          <Small>
            {rhythmText}
            {row.cron && next !== 'planned' && (
              <> · {t(next === 'unknown' ? 'not_confirmed' : 'not_active')}</>
            )}
          </Small>
        </Cell>
        <Cell label={t('columns.last')}>
          <p className="tabular-nums">{lastText}</p>
          {row.last && <Small>{t(`outcomes.${row.last.outcome}`)}</Small>}
          {row.lastSigned && (
            <Small>{t('last_signed', { time: time(row.lastSigned.at) })}</Small>
          )}
          {row.timerStartedAt !== null &&
            row.reasons.includes('started_otherwise') && (
              <Small>
                {t('timer_started', { time: time(row.timerStartedAt) })}
              </Small>
            )}
        </Cell>
        <Cell label={t('columns.live')}>
          {lead ? (
            <>
              <p className="break-words font-medium">
                {lead.name} {lead.version ?? t('unknown')}
              </p>
              {others.length > 0 && (
                <details className="text-muted-foreground text-xs">
                  <summary className="cursor-pointer rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    {t('more_packages', { count: others.length })}
                  </summary>
                  <ul className="mt-1 space-y-0.5">
                    {others.map((entry) => (
                      <li key={entry.name} className="break-words">
                        {entry.name} {entry.version ?? t('unknown')}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </>
          ) : (
            <p className="break-words font-medium">
              {row.live?.version ??
                (row.live?.sha ? (
                  <span className="font-mono">{shortSha(row.live.sha)}</span>
                ) : (
                  t(
                    row.status === 'not_released'
                      ? 'none'
                      : isUnread(row)
                        ? 'unknown'
                        : 'not_tracked'
                  )
                ))}
            </p>
          )}
          {row.live?.publishedAt != null && (
            <Small>
              {t('published_at', { time: time(row.live.publishedAt) })}
            </Small>
          )}
          {row.live && (
            <Small>{t('checked_at', { time: time(row.live.checkedAt) })}</Small>
          )}
        </Cell>
        <Cell label={t('columns.status')}>
          <StatusChip status={row.status} />
          {row.reasons.map((reason) => (
            <Small key={reason}>{t(`reasons.${reason}`)}</Small>
          ))}
          {row.holdUntil !== null && (
            <Small>{t('hold_until', { time: time(row.holdUntil) })}</Small>
          )}
          {row.checkedAt !== null && (
            <Small>
              {t(row.stale ? 'stale_since' : 'read_at', {
                time: time(row.checkedAt),
              })}
            </Small>
          )}
          <div className="flex flex-wrap gap-x-3 gap-y-1">
            {row.last?.url && (
              <EvidenceLink href={row.last.url}>{t('last_run')}</EvidenceLink>
            )}
            {row.evidenceUrl && (
              <EvidenceLink href={row.evidenceUrl}>
                {t('evidence')}
              </EvidenceLink>
            )}
          </div>
        </Cell>
      </dl>
    </li>
  );
}
