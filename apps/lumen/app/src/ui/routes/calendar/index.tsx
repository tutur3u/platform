import { Loading } from '../../components/loading';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@tuturuuu/ui/button';
import { ChevronLeft, ChevronRight, Plus } from '@tuturuuu/icons/lucide';
import { useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { readPreference, writePreference } from '../../preferences';
import { api } from '../../api';
import { LIMITS, relationIds } from '../../../domain/fields';
import { useI18n } from '../../i18n';
import { recordsQuery, useCreateRecords, useUpdateRecord } from '../../queries';
import type { RecordData, StoredRecord } from '../../types';
import {
  agendaDays, agendaTime, calendarMode, civil, days, distance, modes,
  monthStart, reschedule, shift, today, validRange,
} from './dates';
import { Editor } from './editor';
import { sameData } from './snapshot';

const eventsId = 'default-events';
const modeKey = 'lumen.calendar.mode';
type Mode = (typeof modes)[number];
type Draft = { id?: string; data: RecordData };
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
  const { language, errorMessage } = useI18n();
  const vi = language === 'vi';
  const labels = vi
    ? { month: 'Tháng', week: 'Tuần', agenda: 'Lịch trình' }
    : { month: 'Month', week: 'Week', agenda: 'Agenda' };
  const [mode, setMode] = useState<Mode>(() => calendarMode(readPreference(modeKey)));
  const todayHeading = useRef<HTMLHeadingElement>(null);
  const agenda = mode === 'agenda';
  const [anchor, setAnchor] = useState(() => today());
  const [draft, setDraft] = useState<Draft>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const events = useQuery(recordsQuery(eventsId, '', LIMITS.records));
  const tasks = useQuery(recordsQuery('default-tasks', '', LIMITS.records));
  const create = useCreateRecords(eventsId);
  const update = useUpdateRecord();
  const [checking, setChecking] = useState(false);
  const busy = checking || create.isPending || update.isPending;
  const week = mode === 'week';
  const grid = days(anchor, week);
  const fmt = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(vi ? 'vi-VN' : 'en-US', { ...options, timeZone: 'UTC' });
  const full = fmt({ weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
  const weekday = fmt({ weekday: 'short' });
  const month = fmt({ month: 'long', year: 'numeric' });
  const heading = week ? full.formatRange(civil(grid[0]!), civil(grid[6]!)) : month.format(civil(anchor));
  const navigate = (step: number) => {
    const target = week ? shift(anchor, step * 7) : monthStart(anchor, step);
    if (/^\d{4}-/.test(target)) setAnchor(target);
  };
  const hint = vi
    ? 'Kéo hoặc dùng Alt + ←/→ để đổi ngày, ↑/↓ để đổi tuần'
    : 'Drag or use Alt + ←/→ to move a day, ↑/↓ to move a week';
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
      setError(vi ? 'Ngày không hợp lệ' : 'Invalid dates');
      return;
    }
    setError('');
    setNotice('');
    try {
      if (original?.id) {
        setChecking(true);
        const latest = await api<StoredRecord>('/api/records/' + encodeURIComponent(original.id));
        // PUT replaces every field, including links changed outside the editor.
        if (latest.collectionId !== eventsId || !sameData(original.data, latest.data)) {
          setError(
            vi
              ? 'Sự kiện đã thay đổi. Hãy mở lại trước khi lưu.'
              : 'This event changed. Reopen it before saving.'
          );
          await events.refetch();
          return;
        }
        await update.mutateAsync({ id: original.id, data });
      } else await create.mutateAsync([data]);
      setDraft(undefined);
      setAnchor(String(data.start_date));
      setNotice(String(data.title) + ' · ' + full.format(civil(String(data.start_date))));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setChecking(false);
    }
  }
  const records = events.data?.records ?? [];
  const rows = records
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
  const names = new Map(tasks.data?.records.map((t) => [t.id, String(t.data.title)]));
  const current = today();
  const tomorrow = shift(current, 1);
  function jumpToday() {
    flushSync(() => setAnchor(today()));
    todayHeading.current?.focus();
    todayHeading.current?.scrollIntoView({ block: 'nearest' });
  }
  function entry(record: StoredRecord, day: string) {
    const { id, data: d } = record;
    const title = String(d.title);
    const time = d.start_time
      ? agenda ? agendaTime(d, day) : String(d.start_time) + '–' + String(d.end_time)
      : vi ? 'Cả ngày' : 'All day';
    const range = d.start_date === d.end_date ? '' : String(d.start_date) + ' → ' + String(d.end_date);
    const links = relationIds(d.tasks)
      .map((id) => names.get(id) ?? id)
      .join(', ');
    return (
      <Button
        key={id}
        variant="secondary"
        size="sm"
        disabled={busy}
        draggable
        className="h-auto w-full min-w-0 justify-start overflow-hidden rounded-md border-l-2 border-primary bg-primary/10 px-2 py-1 text-left hover:bg-primary/20"
        title={[title, time, range, links, hint].filter(Boolean).join(' · ')}
        onClick={() => open({ id, data: d })}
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
          if (!e.repeat) void save(reschedule(d, offset), record);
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
          <span className="truncate font-semibold">{title}</span>
          {(!agenda || range) && (
            <span className="truncate text-xs text-muted-foreground">
              {agenda ? range : [time, range].filter(Boolean).join(' · ')}
            </span>
          )}
          {links && (
            <span className="truncate text-xs text-primary">
              {vi ? 'Việc' : 'Tasks'} · {links}
            </span>
          )}
        </span>
      </Button>
    );
  }
  function cell(day: string, items: StoredRecord[]) {
    if (!/^\d{4}-/.test(day)) return <div key={day} />;
    const relative = day === current ? (vi ? 'Hôm nay' : 'Today')
      : day === tomorrow ? (vi ? 'Ngày mai' : 'Tomorrow') : '';
    return (
      <section
        key={day}
        aria-label={full.format(civil(day))}
        className={
          agenda
            ? 'grid min-w-0 items-start gap-3 border-b py-4 sm:grid-cols-[13rem_minmax(0,1fr)]'
            : 'min-w-0 border-b border-r p-1 ' +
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
          const record = rows.find((r) => r.id === id);
          if (
            !record ||
            !source ||
            source === day ||
            !grid.includes(source) ||
            source < String(record.data.start_date) ||
            source > String(record.data.end_date)
          )
            return;
          e.preventDefault();
          void save(reschedule(record.data, distance(source, day)), record);
        }}
      >
        <div className="flex items-center justify-between gap-1">
          {agenda && (
            <h3
              ref={day === current ? todayHeading : undefined}
              tabIndex={-1}
              aria-current={day === current ? 'date' : undefined}
              className="rounded-md text-sm font-semibold focus-visible:ring-2 focus-visible:ring-ring"
            >
              {relative && <span className="block text-primary">{relative}</span>}
              <time dateTime={day}>{full.format(civil(day))}</time>
            </h3>
          )}
          <Button
            disabled={busy}
            variant={!agenda && day === current ? 'default' : 'ghost'}
            size="sm"
            aria-label={(vi ? 'Tạo sự kiện ' : 'New event ') + day}
            onClick={() => add(day)}
          >
            {agenda ? <Plus /> : Number(day.slice(-2))}
          </Button>
        </div>
        <div className="grid min-w-0 content-start gap-1">
          {items.map((r) => entry(r, day))}
          {!items.length && agenda && groups.length > 1 && (
            <p className="py-2 text-sm text-muted-foreground">{vi ? 'Hôm nay không có sự kiện' : 'No events today'}</p>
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
    <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col gap-4 overflow-auto p-5">
      <header className="flex flex-wrap items-center gap-2">
        <h1 className="mr-auto text-xl font-semibold">{vi ? 'Lịch' : 'Calendar'}</h1>
        <div className="flex rounded-lg bg-muted p-1">
          {modes.map((m) => (
            <Button
              key={m}
              aria-pressed={mode === m}
              variant={mode === m ? 'outline' : 'ghost'}
              size="sm"
              onClick={() => {
                setMode(m);
                writePreference(modeKey, m);
              }}
            >
              {labels[m]}
            </Button>
          ))}
        </div>
        <Button disabled={busy || !events.data} onClick={() => add(anchor)}>
          <Plus />
          {vi ? 'Tạo sự kiện' : 'New event'}
        </Button>
      </header>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" onClick={jumpToday}>
          {vi ? 'Hôm nay' : 'Today'}
        </Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label={vi ? 'Trước' : 'Previous'}
          onClick={() => navigate(-1)}
        >
          <ChevronLeft />
        </Button>
        <Button variant="ghost" size="icon" aria-label={vi ? 'Sau' : 'Next'} onClick={() => navigate(1)}>
          <ChevronRight />
        </Button>
        <h2 className="text-lg font-semibold">{heading}</h2>
        <span className="ml-auto text-xs text-muted-foreground">{hint}</span>
      </div>
      <span role="status" className="sr-only">
        {notice}
      </span>
      {events.isPending && <Loading />}
      {(events.error || tasks.error) && <p role="alert">{errorMessage(events.error ?? tasks.error)}</p>}
      {partial && <p role="alert">{vi ? 'Chỉ hiển thị một phần dữ liệu' : 'Only some records are shown'}</p>}
      {error && !draft && <p role="alert">{error}</p>}
      {records
        .filter((r) => !scheduled(r))
        .map((r) => (
          <Button key={r.id} variant="outline" onClick={() => open({ id: r.id, data: r.data })}>
            {vi ? 'Kiểm tra ngày' : 'Check dates'} · {String(r.data.title)}
          </Button>
        ))}
      {events.data &&
        (mode === 'agenda' ? (
          <div>
            {cells}
            {!groups.some(({ items }) => items.length) && (
              <div className="rounded-xl border border-dashed p-10 text-center text-muted-foreground">
                {vi ? 'Tháng này chưa có sự kiện' : 'No events this month'}
              </div>
            )}
          </div>
        ) : (
          <div className="min-w-[42rem]">
            <div className="grid grid-cols-7 rounded-t-xl border bg-muted text-center text-sm font-medium">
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
          editing={!!draft.id}
          data={draft.data}
          tasks={tasks.data?.records ?? []}
          busy={busy}
          error={error}
          close={() => setDraft(undefined)}
          save={(data) => void save(data, draft)}
        />
      )}
    </div>
  );
}
