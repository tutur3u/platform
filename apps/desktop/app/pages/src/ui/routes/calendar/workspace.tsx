import { openWebsite } from '../../places/workspace-source';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@tuturuuu/ui/dialog';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Calendar, CalendarReader } from '../../../../../src/page/calendar';
import { textFor } from '../../../../../src/page/text';
import { isValueOf, USUAL_LOCAL } from '../../../../../src/shared/choices/calls';
import type { Source } from '../../../../../src/shared/places/contract';
import type { SideList } from '../../../../../src/shared/side/list';
import { call, onChange } from '../../this-mac';
import { useSide } from '../../app/side';
import { useI18n } from '../../i18n';
import { mountPlanner } from './planner';
import { OwnStore } from '../chat/own-store';
import { SyncNotice, useSync } from './sync-notice';
import { listed, reason } from './workspace-events';
import { periodReader } from './period';

type Props = { source: Source };
type Status = Parameters<CalendarReader['status']>[0];

/** The Mac bar opens the planner itself. A direct page address has no workspace. */
export function PlannerOnly() {
  const { language } = useI18n();
  return <p role="status" className="p-4">{textFor(language).calendarChoose}</p>;
}

export function WorkspaceCalendar(props: Props) {
  return <OwnStore key={props.source.place.word}><Reader {...props} /></OwnStore>;
}

function Reader({ source }: Props) {
  const { language } = useI18n();
  const t = textFor(language);
  const client = useQueryClient();
  const { data, refetch, isPending } = useQuery({
    queryKey: ['calendar-display'],
    queryFn: async () => {
      const answer = await call('calendar.display');
      if (!answer.ok) throw new Error('Calendar settings unavailable');
      const { first, hours, view } = answer.value as Record<string, unknown>;
      if (!isValueOf('calendar.firstDay', first) ||
          !isValueOf('calendar.hours', hours) || !isValueOf('calendar.view', view))
        throw new Error('Unexpected calendar settings');
      return { first, hours, view };
    },
    retry: false,
  });
  useEffect(() => onChange(() => void refetch()), [refetch]);
  const first = data?.first ?? USUAL_LOCAL['calendar.firstDay'];
  const hours = data?.hours ?? USUAL_LOCAL['calendar.hours'];
  const view = data?.view ?? USUAL_LOCAL['calendar.view'];
  const host = useRef<HTMLDivElement>(null);
  const calendar = useRef<Calendar | null>(null);
  const [side, setSide] = useState<SideList | null>(null);
  const [status, setStatus] = useState<Status>('loading');
  const { opened, open, detail, event } = useOpenEvent(source, t, calendar);
  const sync = useSync(source);
  const lost = useRef<ReadonlySet<string>>(new Set());
  const lostNow = sync?.lost.join() ?? '';
  useEffect(() => {
    // The grid is only drawn again if the marks are others now.
    if (lostNow === [...lost.current].join()) return;
    lost.current = new Set(lostNow.split(',').filter(Boolean));
    calendar.current?.tick();
  }, [lostNow]);
  const [failed, setFailed] = useState(false);
  const website = async () => {
    setFailed(!(await openWebsite('calendar', name => call(name))));
  };
  const retry = async () => {
    if (typeof status === 'object' && status.error &&
        [t.calendarStopped, t.calendarSignIn].includes(status.error))
      await source.tryAgain();
    await calendar.current?.refresh();
  };
  useSide(side, event => {
    if (event.is === 'do' && event.action === 'retry')
      void source.tryAgain().then(() => calendar.current?.refresh());
    else calendar.current?.done(event);
  });
  useLayoutEffect(() => {
    if (isPending || !host.current || source.place.is !== 'workspace') return;
    let current = true;
    const period = periodReader(source, client, first, t, setStatus, () => current);
    const hostElement = host.current;
    const planner = mountPlanner(hostElement, language, {
      ...USUAL_LOCAL,
      'calendar.firstDay': first,
      'calendar.hours': hours,
      'calendar.view': view,
    }, {
      period,
      open: id => { if (current) open(id); },
      isOld: ({ origin }) => origin !== undefined && lost.current.has(origin),
      status: state => { if (current) setStatus(state); },
    }, list => { if (current) setSide(list); });
    calendar.current = planner;
    void planner.refresh();
    return () => {
      current = false;
      calendar.current = null;
      hostElement.shadowRoot?.replaceChildren();
    };
  }, [source, language, first, hours, view, t, open, client, isPending]);
  const format = new Intl.DateTimeFormat(language, {
    dateStyle: 'medium', timeStyle: 'long', hour12: hours === '12',
  });
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2 text-sm">
        <span><strong>{source.place.name}</strong> · {t.calendarReadOnly}</span>
        <Button size="sm" variant="outline" onClick={() => void website()}>{t.calendarWeb}</Button>
        {failed && !opened && <span role="alert">{t.calendarWebFailed}</span>}
      </div>
      <SyncNotice sync={sync} time={format} />
      {status !== 'ready' && (
        <div role="status" className="px-4 py-2 text-sm">
          {status === 'moving' ? t.readingPeriod : status === 'loading' ? t.calendarReading : status === 'empty'
            ? t.calendarEmpty : status.error}
          {typeof status === 'object' && status.at !== undefined && (
            <span> {t.lastRead} {format.format(status.at)}</span>
          )}
          {typeof status === 'object' && status.error && (
            <Button size="sm" variant="outline" onClick={() => void retry()}>
              {t.tryAgain}
            </Button>
          )}
        </div>
      )}
      <div className="min-h-0 flex-1" ref={host} />
      <Dialog open={!!opened} onOpenChange={shown => { if (!shown) open(undefined); }}>
        <DialogContent>
          <DialogTitle>{event ? event.title || t.noTitle : t.event}</DialogTitle>
          <DialogDescription>{event
            ? format.format(Number(event.start)) + ' – ' + format.format(Number(event.end))
            : detail.isError ? t.eventsUnavailable : detail.data?.problem ?? t.calendarReading}</DialogDescription>
          {event?.hidden === true && <p>{t.calendarHidden}</p>}
          {event?.origin !== undefined && sync?.lost.includes(event.origin) &&
            <p role="note">{t.syncOldEvent}</p>}
          {event && detail.isError && <p role="status">{t.eventsUnavailable}</p>}
          {!event && !detail.isFetching && <Button onClick={async () => {
            if (detail.data?.reset) await source.tryAgain();
            await detail.refetch();
          }}>{t.tryAgain}</Button>}
          {event?.location && <p>{event.location}</p>}
          {event?.description && <p className="max-h-64 overflow-auto whitespace-pre-wrap break-words">{event.description}</p>}
          <Button variant="outline" onClick={() => void website()}>{t.calendarWeb}</Button>
          {failed && <p role="alert">{t.calendarWebFailed}</p>}
        </DialogContent>
      </Dialog>
    </div>
  );
}

class RefreshUnavailable extends Error {}

export function useOpenEvent(
  source: Source,
  t: ReturnType<typeof textFor>,
  calendar: { current: Pick<Calendar, 'refresh'> | null },
) {
  const [opened, open] = useState<string>();
  const detail = useQuery({
    queryKey: ['workspace-calendar', source.place.word, opened],
    enabled: !!opened,
    retry: false,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      if (!opened || source.place.is !== 'workspace') throw new Error('No event');
      const result = await source.read('event', opened);
      signal.throwIfAborted();
      if (result.is === 'closed' && ['offline', 'failed'].includes(result.why))
        throw new RefreshUnavailable();
      if (result.is !== 'here') return { problem: reason(result, t),
        reset: result.is === 'closed' && ['sign-in', 'stopped'].includes(result.why) };
      if (result.value.id !== opened)
        throw new Error('Event unavailable');
      return { event: { ...listed(result.value), hidden: result.value.fields.hidden,
        description: String(result.value.fields.description ?? '') } };
    },
  });
  const event = detail.isError && !(detail.error instanceof RefreshUnavailable)
    ? undefined : detail.data?.event;
  const { refetch } = detail;
  const refreshDetail = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    refreshDetail.current = opened ? () => void refetch({ cancelRefetch: false }) : null;
    return () => { refreshDetail.current = null; };
  }, [opened, refetch]);
  useEffect(() => source.onNews(() => {
    void calendar.current?.refresh(true);
    refreshDetail.current?.();
  }), [source, calendar]);
  return { opened, open, detail, event };
}
