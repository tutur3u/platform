import { dateLocale } from '../../lib/dates';
import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Button } from '@tuturuuu/ui/button';
import { useEffect, useMemo, useRef } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { EVENT_GROUPS, type EventGroup } from '../../../mind/event-groups';
import type { EventKind } from '../../../mind/types';
import { ErrorState } from '../../components/error-state';
import { Loading } from '../../components/loading';
import { MindTimeline } from '../../components/mind-timeline';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../components/single-line-select';
import { useI18n } from '../../i18n';
import { improveQuery } from '../../improve-api';
import { redraws } from '../../lib/chart-motion';
import { useSearchPart } from '../../lib/list-state';
import { mindStatusQuery, timelinePage } from '../../mind-api';
import { Now, Review } from './activity-review';
import { ExplorerFrame } from './frame';
import { SectionHead } from './section-head';
import type { ActivitySearch } from './search';

const ALL = 'all';
const GROUPS = Object.keys(EVENT_GROUPS) as EventGroup[];

/** What waits for an answer, how Lumen works in the background, and everything that happened, with a way back from every connection it made. */
export function ActivityView({ search }: { search: ActivitySearch }) {
  const { t, language } = useI18n();
  const update = useSearchPart<ActivitySearch>();
  const { show } = search;
  const status = useQuery(mindStatusQuery);
  const summary = useQuery(improveQuery);
  const pages = useInfiniteQuery({
    queryKey: ['mind', 'timeline', show],
    queryFn: ({ pageParam }) => timelinePage({ show, before: pageParam || undefined, limit: 60 }),
    initialPageParam: 0,
    getNextPageParam: (page) => page.events.length >= 60 ? page.events.at(-1)!.id : undefined,
    refetchInterval: 15_000,
    // What the days counted is the same for every choice, so the chart turns to it at once and the list follows.
    placeholderData: keepPreviousData,
  });
  const unread = [summary, status].find((query) => query.error && !query.data);
  // What is above comes first, so nothing below it is pushed down.
  const above = unread !== undefined || (summary.data !== undefined && status.data !== undefined);
  const events = pages.data?.pages.flatMap((page) => page.events) ?? [];
  const activity = pages.data?.pages[0]?.activity;
  const days = useMemo(() => {
    const kinds: readonly EventKind[] | undefined = show && EVENT_GROUPS[show];
    const counts = new Map<string, number>();
    for (const item of activity ?? []) if (!kinds || kinds.includes(item.kind)) counts.set(item.day, (counts.get(item.day) ?? 0) + item.count);
    return Array.from({ length: 30 }, (_, index) => {
      const day = new Date(Date.now() - (29 - index) * 86_400_000).toLocaleDateString('sv-SE');
      return { day, count: counts.get(day) ?? 0 };
    });
  }, [activity, show]);
  const label = (day: string) => new Date(`${day}T12:00`).toLocaleDateString(dateLocale(language), { day: 'numeric', month: 'short' });
  const name = (group: string) => group === ALL ? t('auto.allEvents') : t(`act.${group as EventGroup}`);

  // Whoever comes for what waits starts there, also with the keyboard.
  const review = useRef<HTMLDivElement>(null);
  const [asked, there] = [search.review, summary.data !== undefined && status.data !== undefined];
  useEffect(() => {
    if (!asked || !there) return;
    review.current?.focus();
    update({ review: undefined });
  });

  return (
    <ExplorerFrame tab="activity" search={search} intake={false}>
      {unread ? <ErrorState error={unread.error} onRetry={() => void unread.refetch()} /> : !summary.data || !status.data ? <Loading /> : <>
        <div ref={review} tabIndex={-1} className="rounded-sm"><Review summary={summary.data} /></div>
        <Now status={status.data} />
      </>}
      {!above ? null : pages.error ? <ErrorState error={pages.error} onRetry={() => void pages.refetch()} /> : <>
      <section aria-labelledby="explorer-activity" className="space-y-3">
        <SectionHead id="explorer-activity" title={t('auto.activity')}><Select value={show ?? ALL} onValueChange={(value) => update({ show: value === ALL ? undefined : value as EventGroup })}>
          <SelectTrigger className="w-40" aria-label={t('act.show')}><SelectValue placeholder={t('auto.allEvents')} /></SelectTrigger>
          <SelectContent>{[ALL, ...GROUPS].map((group) => <SelectItem key={group} value={group}>{name(group)}</SelectItem>)}</SelectContent>
        </Select></SectionHead>
        <div ref={redraws} className="rounded-xl border bg-card px-4 py-3"><ResponsiveContainer width="100%" height={88} minWidth={0}>
          <BarChart data={days} accessibilityLayer margin={{ left: 0, right: 0, top: 4, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--border)" />
            <XAxis dataKey="day" tickFormatter={label} minTickGap={40} height={20} tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} tickLine={false} axisLine={false} />
            <YAxis width={40} allowDecimals={false} tickCount={3} tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} tickLine={false} axisLine={false} />
            <Tooltip labelFormatter={(day) => label(String(day))} cursor={{ fill: 'var(--accent)' }}
              contentStyle={{ background: 'var(--popover)', borderColor: 'var(--border)', borderRadius: 'var(--radius)', color: 'var(--popover-foreground)' }} itemStyle={{ color: 'var(--popover-foreground)' }} />
            <Bar name={name(show ?? ALL)} dataKey="count" fill="var(--chart-1)" maxBarSize={20} radius={[4, 4, 0, 0]} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer></div>
      </section>
      {pages.isPending ? <Loading /> : events.length === 0 ? <p className="py-10 text-center text-muted-foreground text-sm">{t(show ? 'act.none' : 'auto.timelineEmpty')}</p> : <MindTimeline events={events} />}
      {pages.hasNextPage && <Button variant="outline" className="w-full" disabled={pages.isFetchingNextPage} onClick={() => void pages.fetchNextPage()}>{t('auto.more')}</Button>}
      </>}
    </ExplorerFrame>
  );
}
