import { dateLocale } from '../../lib/dates';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Button } from '@tuturuuu/ui/button';
import { useMemo } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { EVENTS, type EventKind } from '../../../mind/types';
import { ErrorState } from '../../components/error-state';
import { Loading } from '../../components/loading';
import { MindTimeline } from '../../components/mind-timeline';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../components/single-line-select';
import { useI18n } from '../../i18n';
import { useSearchPart } from '../../lib/list-state';
import { timelinePage } from '../../mind-api';
import { ExplorerFrame } from './frame';
import { SectionHead } from './section-head';
import type { ActivitySearch } from './search';

const ALL = 'all';

/** What Autopilot did and when, with a way back from every connection it made. */
export function ActivityView({ search }: { search: ActivitySearch }) {
  const { t, language } = useI18n();
  const update = useSearchPart<ActivitySearch>();
  const { kind } = search;
  const pages = useInfiniteQuery({
    queryKey: ['mind', 'timeline', kind],
    queryFn: ({ pageParam }) => timelinePage({ kind, before: pageParam || undefined, limit: 60 }),
    initialPageParam: 0,
    getNextPageParam: (page) => page.events.length === 60 ? page.events.at(-1)!.id : undefined,
    refetchInterval: 15_000,
  });
  const events = pages.data?.pages.flatMap((page) => page.events) ?? [];
  const activity = pages.data?.pages[0]?.activity;
  const days = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of activity ?? []) if (!kind || item.kind === kind) counts.set(item.day, (counts.get(item.day) ?? 0) + item.count);
    return Array.from({ length: 30 }, (_, index) => {
      const day = new Date(Date.now() - (29 - index) * 86_400_000).toLocaleDateString('sv-SE');
      return { day, count: counts.get(day) ?? 0 };
    });
  }, [activity, kind]);
  const label = (day: string) => new Date(`${day}T12:00`).toLocaleDateString(dateLocale(language), { day: 'numeric', month: 'short' });
  return (
    <ExplorerFrame tab="activity" search={search} intake={false}>
      {pages.error ? <ErrorState error={pages.error} onRetry={() => void pages.refetch()} /> : <>
      <section aria-labelledby="explorer-activity" className="space-y-3">
        <SectionHead id="explorer-activity" title={t('auto.activity')}><Select value={kind ?? ALL} onValueChange={(value) => update({ kind: value === ALL ? undefined : value as EventKind })}>
          <SelectTrigger className="w-48" aria-label={t('auto.timeline')}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t('auto.allEvents')}</SelectItem>
            {EVENTS.map((item) => <SelectItem key={item} value={item}>{t(`event.${item}`, { n: '' }).replace(/\s+/g, ' ')}</SelectItem>)}
          </SelectContent>
        </Select></SectionHead>
        <div className="rounded-xl border bg-card p-4 sm:p-5"><ResponsiveContainer width="100%" height={150} minWidth={0}>
          <BarChart data={days} accessibilityLayer margin={{ left: 0, right: 0, top: 8, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--border)" />
            <XAxis dataKey="day" tickFormatter={label} minTickGap={40} tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} tickLine={false} axisLine={false} />
            <YAxis width={40} allowDecimals={false} tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} tickLine={false} axisLine={false} />
            <Tooltip labelFormatter={(day) => label(String(day))} cursor={{ fill: 'var(--accent)' }}
              contentStyle={{ background: 'var(--popover)', borderColor: 'var(--border)', borderRadius: 'var(--radius)', color: 'var(--popover-foreground)' }} itemStyle={{ color: 'var(--popover-foreground)' }} />
            <Bar name={kind ? t(`event.${kind}`, { n: '' }) : t('auto.allEvents')} dataKey="count" fill="var(--chart-1)" maxBarSize={20} radius={[4, 4, 0, 0]} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer></div>
      </section>
      {pages.isPending ? <Loading /> : events.length === 0 ? <p className="py-10 text-center text-muted-foreground text-sm">{t('auto.timelineEmpty')}</p> : <MindTimeline events={events} />}
      {pages.hasNextPage && <Button variant="outline" className="w-full" disabled={pages.isFetchingNextPage} onClick={() => void pages.fetchNextPage()}>{t('auto.more')}</Button>}
      </>}
    </ExplorerFrame>
  );
}
