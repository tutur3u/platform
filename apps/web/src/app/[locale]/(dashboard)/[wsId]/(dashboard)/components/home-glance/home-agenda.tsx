'use client';

import { Button } from '@tuturuuu/ui/button';
import { getEventStyles } from '@tuturuuu/utils/color-helper';
import { cn } from '@tuturuuu/utils/format';
import { useFormatter, useTranslations } from 'next-intl';
import type { ArtifactRow } from '../mira-artifact-data';
import { HomeGlanceSection } from './home-glance-section';
import { type AgendaEvent, todayAgenda } from './home-glance-rows';
import { useHomeGlanceRows } from './use-home-glance';

const clock = { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } as const;

function useEventText(now: Date) {
  const t = useTranslations('dashboard.home_glance');
  const format = useFormatter();
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const time = (value: Date | string) =>
    format.dateTime(new Date(value), { ...clock, timeZone });

  const length = (event: AgendaEvent) => {
    const total = Math.round(
      (Date.parse(event.endDate) - Date.parse(event.date)) / 60_000
    );
    const parts = [
      [Math.floor(total / 60), 'hour'],
      [total % 60, 'minute'],
    ] as const;
    return parts
      .filter(([value]) => value > 0)
      .map(([value, unit]) =>
        format.number(value, { style: 'unit', unit, unitDisplay: 'long' })
      )
      .join(' ');
  };

  const detail = (event: AgendaEvent) => {
    const when =
      event.state === 'now'
        ? t('now_until', { time: time(event.endDate) })
        : event.state === 'next'
          ? format.relativeTime(new Date(event.date), now)
          : length(event);
    // The Join button already stands for a meeting's address.
    const place = event.joinUrl ? undefined : event.detail;
    return [when, place].filter(Boolean).join(' · ');
  };

  return { detail, time };
}

function EventBlock({
  day,
  detail,
  event,
  faded,
  joinable,
  wsId,
}: {
  day: string;
  detail: string;
  event: ArtifactRow;
  faded?: boolean;
  joinable?: boolean;
  wsId: string;
}) {
  const t = useTranslations('dashboard.home_glance');
  const colors = getEventStyles(event.color || 'BLUE');
  const title = event.title || t('untitled_event');
  return (
    <div
      className={cn(
        'relative flex min-w-0 flex-1 items-center gap-3 rounded-xl px-3 py-2 has-[a[data-event]:focus-visible]:outline-2 has-[a[data-event]:focus-visible]:outline-ring',
        colors.bg
      )}
    >
      <div className="min-w-0 flex-1">
        <a
          data-event=""
          href={`/${encodeURIComponent(wsId)}/calendar?${new URLSearchParams({ eventId: event.id, date: day })}`}
          className={cn(
            'block truncate font-semibold text-sm outline-none after:absolute after:inset-0',
            faded && 'text-muted-foreground'
          )}
        >
          {title}
        </a>
        <p
          className={cn(
            'truncate text-xs first-letter:uppercase',
            faded ? 'text-muted-foreground' : 'text-foreground/75'
          )}
        >
          {detail}
        </p>
      </div>
      {joinable && event.joinUrl && (
        <Button asChild size="sm">
          <a
            href={event.joinUrl}
            target="_blank"
            rel="noreferrer"
            aria-label={t('join_event', { title })}
            className="relative"
          >
            {t('join')}
          </a>
        </Button>
      )}
    </div>
  );
}

function NowLine({ time }: { time: string }) {
  const t = useTranslations('dashboard.home_glance');
  return (
    <li className="flex items-center gap-3 font-semibold text-dynamic-red text-sm">
      <span className="w-11 shrink-0 tabular-nums">
        <span className="sr-only">{t('now')} </span>
        {time}
      </span>
      <span aria-hidden className="h-0.5 flex-1 rounded-full bg-current" />
    </li>
  );
}

export function HomeAgenda({ now, wsId }: { now: Date; wsId: string }) {
  const t = useTranslations('dashboard.home_glance');
  const text = useEventText(now);
  const query = useHomeGlanceRows('calendar', wsId);
  const { allDay, timed } = todayAgenda(query.data ?? [], now);
  const day = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
  ].join('-');
  // The line sits below what has started and above what has not.
  const started = timed.filter(({ date }) => Date.parse(date) <= now.getTime());
  const row = (event: AgendaEvent) => (
    <li key={event.id} className="flex items-stretch gap-3">
      <time
        dateTime={event.date}
        className="w-11 shrink-0 pt-2 text-muted-foreground text-sm tabular-nums"
      >
        {text.time(event.date)}
      </time>
      <EventBlock
        day={day}
        detail={text.detail(event)}
        event={event}
        faded={event.state === 'past'}
        joinable={event.state === 'now' || event.state === 'next'}
        wsId={wsId}
      />
    </li>
  );

  return (
    <HomeGlanceSection
      title={t('agenda')}
      href={`/${encodeURIComponent(wsId)}/calendar`}
      loading={query.isPending}
      error={
        query.data
          ? undefined
          : query.denied
            ? t('agenda_denied')
            : query.isError
              ? t('agenda_failed')
              : undefined
      }
      onRetry={query.denied ? undefined : () => void query.refetch()}
      empty={allDay.length + timed.length === 0 ? t('no_events') : undefined}
    >
      <ul className="space-y-2">
        {allDay.map((event) => (
          <li key={event.id} className="flex">
            <EventBlock
              day={day}
              detail={[t('all_day'), event.detail].filter(Boolean).join(' · ')}
              event={event}
              wsId={wsId}
            />
          </li>
        ))}
        {started.map(row)}
        {timed.length > 0 && <NowLine time={text.time(now)} />}
        {timed.slice(started.length).map(row)}
      </ul>
    </HomeGlanceSection>
  );
}
