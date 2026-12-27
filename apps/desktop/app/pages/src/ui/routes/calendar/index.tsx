import { cn } from '@tuturuuu/utils/format';
import { dateLocale, showDate } from '../../lib/dates';
import { Loading } from '../../components/loading';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@tuturuuu/ui/button';
import { CalendarDays, ChevronLeft, ChevronRight, Plus, Repeat } from '@tuturuuu/icons/lucide';
import { useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { readPreference, writePreference } from '../../preferences';
import { api } from '../../api';
import { LIMITS, relationIds } from '../../../domain/fields';
import { useRepeatDay } from '../../guidance-api';
import { useI18n } from '../../i18n';
import { useDeleteOne } from '../../lib/use-delete-one';
import { recordsQuery, useCreateRecords, useUpdateRecord } from '../../queries';
import type { RecordData, StoredRecord } from '../../types';
import {
  agendaDays, agendaTime, calendarMode, civil, days, distance, modes,
  monthStart, reschedule, shift, today, validRange,
} from './dates';
import { Editor } from './editor';
import { type Entry, QuietEntry, repeatsQuery, withRepeats } from './repeats';
import { sameData } from './snapshot';
import { EmptyState } from '../../components/empty-state';
import { Page, PageTitle } from '../../components/page';
import { ViewSwitch } from '../../components/view-switch';
import { kept, useKept } from '../../lib/same-place';
import { useNarrow } from '../../lib/use-narrow';
import { usePageContext } from '../../page-context';

const eventsId = 'default-events';
const modeKey = 'lumen.calendar.mode';
type Mode = (typeof modes)[number];
/** at: the day of a repeating event that was opened. */
type Draft = { id?: string; data: RecordData; at?: string };
const dragType = 'application/x-lumen-calendar';
function scheduled({ data }: StoredRecord) {
  return scheduledData(data);
}
function scheduledData(d: RecordData) {
  return validRange(
    String(d.start_date),
    String(d.end_date),
    String(d.start_time ?? ''),
    String(d.end_time ?? '')
  );
}

export function CalendarView() {
  const { t, language, errorMessage } = useI18n();
  const narrow = useNarrow();
  const [mode, setMode] = useState<Mode>(() => calendarMode(readPreference(modeKey), narrow));
  const todayHeading = useRef<HTMLHeadingElement>(null);
  const agenda = mode === 'agenda';
  const [anchor, setAnchor] = useState(() => kept('day', '') ?? today());
  useKept('day', anchor === today() ? undefined : anchor);
  const [draft, setDraft] = useState<Draft>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const events = useQuery(recordsQuery(eventsId, '', LIMITS.records));
  const tasks = useQuery(recordsQuery('default-tasks', '', LIMITS.records));
  const create = useCreateRecords(eventsId);
  const update = useUpdateRecord();
  const [checking, setChecking] = useState(false);
  const oneDay = useRepeatDay();
  const { deleting, deleteOne } = useDeleteOne();
  const busy = checking || create.isPending || update.isPending || deleting || oneDay.isPending;
  const week = mode === 'week';
  /** Seven days side by side on a phone have room for a name each. */
  const tight = narrow && !agenda;
  const grid = days(anchor, week);
  // A month's grid also shows days of the months around it; the page is about the month itself.
  const [from, to] = week ? [grid[0]!, grid[6]!] : [monthStart(anchor), shift(monthStart(anchor, 1), -1)];
  usePageContext(draft?.id ? { kind: 'record', id: draft.id } : { kind: 'calendar', from, to });
  const repeats = useQuery(repeatsQuery(grid[0]!, grid[grid.length - 1]!));
  const fmt = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(dateLocale(language), { ...options, timeZone: 'UTC' });
  const full = fmt({ weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
  const weekday = fmt({ weekday: 'short' });
  const month = fmt({ month: 'long', year: 'numeric' });
  const heading = week ? full.formatRange(civil(grid[0]!), civil(grid[6]!)) : month.format(civil(anchor));
  const navigate = (step: number) => {
    const target = week ? shift(anchor, step * 7) : monthStart(anchor, step);
    if (/^\d{4}-/.test(target)) setAnchor(target);
  };
  const hint = t('cal.hint');
  function open(next: Draft) {
    setError('');
    setNotice('');
    setDraft(next);
  }
  function add(day: string) {
    open({ data: { start_date: day, end_date: day } });
  }
  async function save(data: RecordData, original?: Draft) {
    if (busy) return;
    if (!scheduledData(data)) {
      setError(t('cal.invalid'));
      return;
    }
    setError('');
    setNotice('');
    try {
      if (original?.id) {
        setChecking(true);
        const latest = await api<StoredRecord>('/api/records/' + encodeURIComponent(original.id));
        if (latest.collectionId !== eventsId || !sameData(original.data, latest.data)) {
          setError(
            t('cal.stale')
          );
          await events.refetch();
          return;
        }
        await update.mutateAsync({ id: original.id, before: latest.data, data });
      } else await create.mutateAsync([data]);
      setDraft(undefined);
      if (!original?.at) setAnchor(String(data.start_date));
      setNotice(String(data.title) + ' · ' + full.format(civil(String(data.start_date))));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setChecking(false);
    }
  }
  function changeDay(to?: string) {
    const { id, at } = draft!;
    oneDay.mutate({ id: id!, at: at!, to }, { onSuccess: () => setDraft(undefined) });
  }
  const records = events.data?.records ?? [];
  /** Moves the whole event, or only this day of a repeating one. */
  function place(record: Entry, offset: number) {
    if (record.at) oneDay.mutate({ id: record.id, at: record.at, to: shift(record.at, offset) });
    else void save(reschedule(record.data, offset), record);
  }
  const rows = withRepeats(records, repeats.data?.items ?? [])
    .filter(scheduled)
    .filter(
      ({ data }) => String(data.start_date) <= grid[grid.length - 1]! && String(data.end_date) >= grid[0]!
    )
    .sort(
      (a, b) =>
        String(a.data.start_date).localeCompare(String(b.data.start_date)) ||
        String(a.data.start_time ?? '').localeCompare(String(b.data.start_time ?? '')) ||
        String(a.data.title).localeCompare(String(b.data.title))
    );
  const names = new Map(tasks.data?.records.map((task) => [task.id, String(task.data.title)]));
  const current = today();
  const tomorrow = shift(current, 1);
  function jumpToday() {
    flushSync(() => setAnchor(today()));
    todayHeading.current?.focus();
    todayHeading.current?.scrollIntoView({ block: 'nearest' });
  }
  function entry(record: Entry, day: string) {
    const { id, data: d, at } = record;
    if (record.quiet) return <QuietEntry key={id + day} entry={record} tight={tight} />;
    const title = String(d.title);
    const time = d.start_time
      ? agenda ? agendaTime(d, day) : String(d.start_time) + '–' + String(d.end_time)
      : t('cal.allDay');
    const range = d.start_date === d.end_date ? '' : showDate(String(d.start_date), language) + ' → ' + showDate(String(d.end_date), language);
    const links = relationIds(d.tasks)
      .flatMap((id) => names.get(id) ?? [])
      .join(', ');
    return (
      <Button
        key={id + (at ?? '')}
        variant="secondary"
        size="sm"
        disabled={busy}
        draggable
        className={cn('h-auto w-full min-w-0 justify-start overflow-hidden rounded-md border-l-2 border-primary bg-primary/10 px-2 py-1 text-left hover:bg-primary/20', tight && 'min-h-6 rounded-sm px-1 py-0.5 text-[0.6875rem]')}
        title={[title, time, range, links, hint].filter(Boolean).join(' · ')}
        onClick={() => open({ id, data: records.find((r) => r.id === id)?.data ?? d, at })}
        onDragStart={(e) => {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData(dragType, day + '|' + id);
        }}
        onKeyDown={(e) => {
          if (!e.altKey) return;
          const offset = (
            { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 } as Record<string, number>
          )[e.key];
          if (!offset) return;
          e.preventDefault();
          if (!e.repeat) place(record, offset);
        }}
      >
        {agenda && (
          <span className="w-24 shrink-0 text-xs tabular-nums">
            {d.start_time ? time : (
              <span className="rounded-full bg-primary px-2 py-0.5 text-primary-foreground">{time}</span>
            )}
          </span>
        )}
        <span className="grid min-w-0 gap-0.5">
          <span className="flex min-w-0 items-center gap-1 font-semibold"><span className="truncate">{title}</span>{at && !tight && <Repeat role="img" aria-label={t('field.repeat')} className="size-3 shrink-0" />}</span>
          {!tight && (!agenda || range) && (
            <span className="truncate text-xs text-muted-foreground">
              {agenda ? range : [time, range].filter(Boolean).join(' · ')}
            </span>
          )}
          {!tight && links && (
            <span className="truncate text-xs text-primary">
              {t('cal.tasks')} · {links}
            </span>
          )}
        </span>
      </Button>
    );
  }
  function cell(day: string, items: Entry[]) {
    if (!/^\d{4}-/.test(day)) return <div key={day} />;
    const relative = day === current ? t('cal.today')
      : day === tomorrow ? t('cal.tomorrow') : '';
    return (
      <section
        key={day}
        aria-label={full.format(civil(day))}
        className={
          agenda
            ? 'grid min-w-0 items-start gap-3 border-b py-4 sm:grid-cols-[13rem_minmax(0,1fr)]'
            : `min-w-0 border-b border-r ${tight ? 'p-0.5' : 'p-1'} ` +
              (week
                ? 'min-h-80'
                : day.slice(0, 7) === anchor.slice(0, 7)
                  ? 'min-h-28'
                  : 'min-h-28 bg-muted/40')
        }
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes(dragType)) {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
          }
        }}
        onDrop={(e) => {
          const [source, id] = e.dataTransfer.getData(dragType).split('|');
          const record = rows.find((r) => r.id === id && !r.quiet && source! >= String(r.data.start_date) && source! <= String(r.data.end_date));
          if (
            !record ||
            !source ||
            source === day ||
            !grid.includes(source)
          )
            return;
          e.preventDefault();
          place(record, distance(source, day));
        }}
      >
        <div className="flex items-center justify-between gap-1">
          {agenda && (
            <h3
              ref={day === current ? todayHeading : undefined}
              tabIndex={-1}
              aria-current={day === current ? 'date' : undefined}
              className="rounded-md text-sm font-semibold"
            >
              {relative && <span className="block text-primary">{relative}</span>}
              <time dateTime={day}>{full.format(civil(day))}</time>
            </h3>
          )}
          <Button
            disabled={busy}
            variant={!agenda && day === current ? 'default' : 'ghost'}
            size="sm"
            className={tight ? 'w-full px-0' : undefined}
            aria-label={t('cal.newOn', { date: showDate(day, language) })}
            onClick={() => add(day)}
          >
            {agenda ? <Plus /> : Number(day.slice(-2))}
          </Button>
        </div>
        <div className="grid min-w-0 content-start gap-1">
          {items.map((r) => entry(r, day))}
          {!items.length && agenda && groups.length > 1 && (
            <p className="py-2 text-sm text-muted-foreground">{t('cal.noneToday')}</p>
          )}
        </div>
      </section>
    );
  }
  const groups = agenda ? agendaDays(anchor, rows, current) : [];
  const cells = agenda
    ? groups.map(({ day, items }) => cell(day, items))
    : grid.map((day) => cell(day, rows.filter(({ data }) =>
        String(data.start_date) <= day && day <= String(data.end_date)
      )));
  const partial = [events.data, tasks.data].some((d) => d && d.records.length < d.total);
  return (
    <Page className="flex flex-col gap-4 pb-24 md:pb-24">
      <header className="flex flex-wrap items-center gap-2">
        <div className="mr-auto"><PageTitle>{t('nav.desktopCalendar')}</PageTitle></div>
        <ViewSwitch label={t('daily.view')} value={mode} options={modes.map((value) => ({ value, label: t(`cal.${value}`) }))}
          onChange={(next) => {
            setMode(next);
            // A phone always starts with the agenda, so what is chosen there says nothing about a wide screen.
            if (!narrow) writePreference(modeKey, next);
          }} />
        <Button disabled={busy || !events.data} onClick={() => add(anchor)}>
          <Plus />
          {t('cal.new')}
        </Button>
      </header>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" onClick={jumpToday}>
          {t('cal.today')}
        </Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label={t('cal.previous')}
          onClick={() => navigate(-1)}
        >
          <ChevronLeft />
        </Button>
        <Button variant="ghost" size="icon" aria-label={t('cal.next')} onClick={() => navigate(1)}>
          <ChevronRight />
        </Button>
        <h2 className="text-lg font-semibold">{heading}</h2>
        <span className="ml-auto text-xs text-muted-foreground max-sm:hidden">{hint}</span>
      </div>
      <span role="status" className="sr-only">
        {notice}
      </span>
      {events.isPending && <Loading />}
      {(events.error || tasks.error || repeats.error) && <p role="alert">{errorMessage(events.error ?? tasks.error ?? repeats.error)}</p>}
      {partial && <p role="alert">{t('daily.partial')}</p>}
      {error && !draft && <p role="alert">{error}</p>}
      {records
        .filter((r) => !scheduled(r))
        .map((r) => (
          <Button key={r.id} variant="outline" onClick={() => open({ id: r.id, data: r.data })}>
            {t('cal.check')} · {String(r.data.title)}
          </Button>
        ))}
      {events.data &&
        (mode === 'agenda' ? (
          <div>
            {cells}
            {!groups.some(({ items }) => items.length) && (
              <div className="pt-4">
                <EmptyState icon={CalendarDays} title={t('cal.empty')} hint={t('cal.emptyHint')}>
                  <Button variant="outline" disabled={busy} onClick={() => add(anchor)}><Plus aria-hidden="true" />{t('cal.new')}</Button>
                </EmptyState>
              </div>
            )}
          </div>
        ) : (
          <div>
            <div className="grid grid-cols-7 rounded-t-xl border bg-muted text-center text-xs font-medium sm:text-sm">
              {grid.slice(0, 7).map((d) => (
                <div className="py-2" key={d}>
                  {weekday.format(civil(d))}
                </div>
              ))}
            </div>
            <div className="grid grid-cols-7 border-l">{cells}</div>
          </div>
        ))}
      {draft && (
        <Editor
          id={draft.id}
          data={draft.data}
          tasks={tasks.data?.records ?? []}
          busy={busy}
          error={error}
          close={() => setDraft(undefined)}
          remove={() => {
            if (draft.id) void deleteOne(draft.id, t('cal.deleted')).then((done) => { if (done) setDraft(undefined); });
          }}
          save={(data) => void save(data, draft)}
          one={draft.id && draft.at ? { at: draft.at, onSkip: () => changeDay(), onMove: changeDay } : undefined}
        />
      )}
    </Page>
  );
}
