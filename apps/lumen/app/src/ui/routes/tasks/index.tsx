import { startInLine } from '../../../domain/value-lists';
import { DateText, useDates } from '../../components/date-text';
import { Loading } from '../../components/loading';
import { useQuery } from '@tanstack/react-query';
import { Link, useBlocker } from '@tanstack/react-router';
import { ListChecks, Repeat, SquareArrowOutUpRight, Trash2 } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { DateInput } from '../../components/date-input';
import { Input } from '@tuturuuu/ui/input';
import { toast } from '@tuturuuu/ui/sonner';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { EmptyState } from '../../components/empty-state';
import { ErrorState } from '../../components/error-state';
import { Gradually } from '../../components/gradually';
import { Page, PageTitle } from '../../components/page';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../components/single-line-select';
import { RepeatFold, useRepeats } from '../../components/repeat';
import { sameValue } from '../../../domain/fields';
import { repeatOf } from '../../../domain/repeat';
import { ViewSwitch } from '../../components/view-switch';
import { useI18n } from '../../i18n';
import { kept, useKept } from '../../lib/same-place';
import { useDeleteOne } from '../../lib/use-delete-one';
import { listPage, usePageContext } from '../../page-context';
import { linksQuery, RECORD_PAGE, recordsQuery, useCreateRecords, useUpdateRecord } from '../../queries';
import type { RecordData, StoredRecord } from '../../types';
import { compare, due, localDay, move, priorities, priority, stage, stages, type Stage } from './model';
import { settles } from '../../lib/list-motion';

const collection = 'default-tasks';
const dragType = 'application/x-lumen-task';

function Events({ id }: { id: string }) {
  const { t, errorMessage } = useI18n();
  const links = useQuery(linksQuery(id));
  if (links.error) return <p role="alert">{errorMessage(links.error)}</p>;
  const events = links.data?.incoming.filter(link => link.field === 'tasks' && link.record.collectionId === 'default-events');
  return events?.length ? <p className="text-muted-foreground text-sm">{t('task.events')} · {events.map(link => link.record.title).join(', ')}</p> : null;
}

function Editor({ record, busy, hint, save, cancel }: {
  record?: StoredRecord;
  /** Stands under the fields until something else has to be said there, so nothing below moves. */
  hint?: ReactNode;
  busy: boolean;
  /** What was changed, and the task it was changed from. */
  save: (data: RecordData, before?: StoredRecord) => Promise<boolean>;
  cancel?: () => void;
}) {
  const { t } = useI18n();
  const [repeat, setRepeat] = useState(String(record?.data.repeat ?? ''));
  const [title, setTitle] = useState(String(record?.data.title ?? ''));
  const [level, setLevel] = useState<string>(priority(record?.data ?? {}) ?? 'none');
  const [date, setDate] = useState(String(record?.data.due_date ?? ''));
  // A task that changes while it is edited keeps the newer values of everything not edited here.
  const newest = useRef(record);
  newest.current = record;
  const began = useRef(record);
  const refused = useRef(false);
  const values: RecordData = { title: title.trim(), priority: level === 'none' ? null : level, due_date: date || null, repeat: repeat || null };
  const [opened] = useState(record ? values : {});
  const pending = !!record || !!title || level !== 'none' || !!date || !!repeat;
  useBlocker({
    shouldBlockFn: () => pending,
    enableBeforeUnload: pending,
  });
  function clearDraft() {
    setTitle('');
    setLevel('none');
    setDate('');
    setRepeat('');
  }
  return <form className="flex flex-wrap items-center gap-2" onSubmit={async event => {
    event.preventDefault();
    if (busy || !title.trim()) return;
    const edited = Object.fromEntries(Object.entries(values).filter(([key, value]) => !sameValue(value, opened[key])));
    if (record && !Object.keys(edited).length) return cancel?.();
    // Refused because it changed elsewhere: the message says so, and saving again means it.
    if (await save(edited, refused.current ? newest.current : began.current)) clearDraft();
    else refused.current = true;
  }}>
    <Input className="min-w-32 flex-1" required disabled={busy} aria-label={t('task.title')} placeholder={t('task.title')} value={title} onChange={e => setTitle(e.target.value)} />
    <Select disabled={busy} value={level} onValueChange={setLevel}>
      <SelectTrigger className="w-40" aria-label={t('task.priority')}><SelectValue placeholder={t('task.priority')} /></SelectTrigger>
      <SelectContent>{(['none', ...priorities] as const).map(p => <SelectItem key={p} value={p}>{p === 'none' ? t('task.none') : t(`choice.${p}`)}</SelectItem>)}</SelectContent>
    </Select>
    <DateInput className="w-40" disabled={busy} aria-label={t('task.deadline')} value={date} onChange={setDate} />
    {(record || pending) && <RepeatFold value={repeat} day={date || undefined} onChange={setRepeat} />}
    <Button type="submit" disabled={busy || !title.trim()}>{record ? t('app.save') : t('task.add')}</Button>
    {(cancel || pending) && <Button type="button" variant="ghost" disabled={busy} onClick={cancel ?? clearDraft}>{t('app.cancel')}</Button>}
    {!record && pending ? <p role="status" className="mt-2 w-full">{t('task.finish')}</p> : hint}
  </form>;
}

export function TasksView() {
  const { errorMessage, t } = useI18n();
  const repeats = useRepeats();
  const dates = useDates();
  const [limit, setLimit] = useState(() => kept('most', 0) ?? RECORD_PAGE);
  useKept('most', limit);
  const query = useQuery(recordsQuery(collection, '', limit));
  const create = useCreateRecords(collection);
  const update = useUpdateRecord();
  const [board, setBoard] = useState(() => kept('board', true) ?? true);
  useKept('board', board);
  const [editing, setEditing] = useState<string>();
  usePageContext(listPage({ record: editing, dataset: collection }));
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [target, setTarget] = useState<Stage>();
  const [today, setToday] = useState(() => localDay(new Date()));
  const dragged = useRef<string | null>(null);
  const locked = useRef(false);
  const { deleting, deleteOne } = useDeleteOne();
  const busy = create.isPending || update.isPending || deleting;
  useEffect(() => {
    const timer = setInterval(() => setToday(localDay(new Date())), 60000);
    return () => clearInterval(timer);
  }, []);

  async function persist(data: RecordData, record?: StoredRecord, focus = false) {
    if (locked.current) return false;
    locked.current = true;
    setError('');
    setNotice('');
    try {
      const saved = record ? await update.mutateAsync({ id: record.id, before: record.data, data }) : (await create.mutateAsync([data]))[0];
      // Done for this time: a repeating task goes on to its next day.
      const next = saved && stage(data) === 'done' && stage(saved.data) !== 'done' && repeatOf(saved.data.repeat) ? String(saved.data.due_date) : '';
      if (!saved || (!next && stage(saved.data) !== stage(data) && !(record && stage(record.data) === stage(data)))) {
        setError(t('task.failed'));
        return false;
      }
      if (record?.id === editing) setEditing(undefined);
      if (next) toast.success(t('repeat.doneNext', { when: dates.full(next) }));
      setNotice([t('task.saved'), saved.data.title, t(`choice.${stage(saved.data)}`)].join(' · '));
      if (focus) requestAnimationFrame(() => document.getElementById('task-' + saved.id)?.focus());
      return true;
    } catch (cause) {
      setError(errorMessage(cause));
      return false;
    } finally {
      locked.current = false;
    }
  }

  if (query.isPending) return <Loading />;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const { records, total } = query.data;
  function change(record: StoredRecord, next: Stage) {
    if (!busy && next !== stage(record.data)) void persist(move(record.data, next), record, true);
  }

  function card(record: StoredRecord) {
    const { id, data } = record;
    const current = stage(data);
    const title = String(data.title || t('task.untitled'));
    const level = priority(data);
    const urgency = due(data, today);
    const canMove = !busy && !editing;
    return <li key={id} draggable={canMove}
      onDragStart={event => {
        dragged.current = id;
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData(dragType, id);
      }}
      onDragEnd={() => { dragged.current = null; setTarget(undefined); }}
      className="flex flex-wrap items-center gap-2 rounded-xl border bg-card p-3 shadow-sm">
      {editing === id ? <div className="w-full space-y-2">
        <Editor record={record} busy={busy} cancel={() => setEditing(undefined)}
          save={(patch, before = record) => persist({ ...before.data, ...patch }, before, true)} />
        <Events id={id} />
      </div> : <>
        <div className="min-w-0 grow-[999] basis-44 space-y-1">
          <button type="button" id={'task-' + id} aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight"
            className="w-full cursor-grab break-words rounded-sm text-left font-semibold hover:underline"
            disabled={!canMove}
            onClick={() => setEditing(id)}
            onKeyDown={event => {
              if (!event.altKey || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
              event.preventDefault();
              const next = stages[stages.indexOf(current) + (event.key === 'ArrowLeft' ? -1 : 1)];
              if (next && canMove && !event.repeat) change(record, next);
            }}>{title}</button>
          {data.details && <p className="line-clamp-2 break-words text-muted-foreground text-sm">{startInLine(undefined, 'details', String(data.details), 300)}</p>}
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            {level && <span className="rounded-md bg-muted px-2 py-1 font-medium text-foreground">{t(`choice.${level}`)}</span>}
            {data.due_date && <span className={urgency === 'late' ? 'text-destructive' : ''}>
              {urgency && t(`task.${urgency}`) + ' · '}<DateText value={String(data.due_date)} relative={urgency !== 'today'} />
            </span>}
            {repeatOf(data.repeat) && <span className="flex min-w-0 items-center gap-1"><Repeat aria-hidden="true" className="size-3.5 shrink-0" />{repeats.sentence(data.repeat)}</span>}
          </div>
        </div>
        <div className="flex min-w-0 grow basis-52 items-center gap-1">
        <Select disabled={!canMove} value={current} onValueChange={value => {
          const next = stages.find(s => s === value);
          if (next) change(record, next);
        }}>
          <SelectTrigger className="min-w-0 flex-1" aria-label={t('task.status') + ' · ' + title}><SelectValue placeholder={t('task.status')} /></SelectTrigger>
          <SelectContent>{stages.map(s => <SelectItem key={s} value={s}>{t(`choice.${s}`)}</SelectItem>)}</SelectContent>
        </Select>
          <Button asChild size="icon" variant="ghost" className="size-8">
            <Link to="/c/$collectionId" params={{ collectionId: collection }} search={{ record: id }} draggable={false}
              aria-label={t('daily.openNamed', { name: title })} title={t('daily.open')}><SquareArrowOutUpRight aria-hidden="true" className="size-4" /></Link>
          </Button>
          <Button size="icon" variant="ghost" className="size-8" disabled={!canMove} aria-label={t('daily.deleteNamed', { name: title })} title={t('app.delete')}
            onClick={() => void deleteOne(id, t('task.deleted'))}><Trash2 aria-hidden="true" className="size-4" /></Button>
        </div>
      </>}
    </li>;
  }

  return <Page className="space-y-4 pb-24 text-sm md:pb-24">
    <header className="flex flex-wrap items-center gap-2">
      <div className="mr-auto"><PageTitle>{t('nav.desktopTasks')}</PageTitle></div>
      {total > 0 && <ViewSwitch label={t('daily.view')} value={board ? 'board' : 'list'} disabled={!!editing} onChange={(view) => setBoard(view === 'board')}
        options={[{ value: 'board', label: t('task.board') }, { value: 'list', label: t('task.list') }]} />}
    </header>
    <Editor busy={busy || !!editing} save={data => persist(move(data, 'todo'))}
      hint={editing ? <p className="mt-2 w-full text-muted-foreground">{t('task.finish')}</p> : records.length > 0 && <p className="mt-2 w-full text-muted-foreground max-sm:hidden">{t('task.hint')}</p>} />
    <p role="status" className="sr-only">{notice}</p>
    {error && <p role="alert" className="text-destructive">{error}</p>}
    {records.length < total && <div className="flex items-center gap-2">{t('task.shown', { n: records.length, total })}
      {records.length >= limit && <Button variant="outline" disabled={query.isFetching} onClick={() => setLimit(limit + RECORD_PAGE)}>{t('records.more')}</Button>}
    </div>}
    {total === 0 ? <EmptyState icon={ListChecks} title={t('task.empty')} hint={t('task.emptyHint')} /> : <div className={board ? 'grid gap-3 md:grid-cols-3' : 'space-y-4'}>
      {stages.map(s => {
        const rows = records.filter(r => stage(r.data) === s).sort((a, b) => compare(a.data, b.data));
        return <section key={s} aria-label={t(`choice.${s}`)} className={target === s
          ? 'min-w-0 rounded-xl bg-primary/15 p-3' : 'min-w-0 rounded-xl bg-muted/50 p-3'}
          onDragOver={event => {
            if (!dragged.current || !event.dataTransfer.types.includes(dragType)) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = 'move';
            setTarget(s);
          }}
          onDrop={event => {
            event.preventDefault();
            const id = event.dataTransfer.getData(dragType);
            const record = records.find(r => r.id === id && id === dragged.current);
            dragged.current = null;
            setTarget(undefined);
            if (record) change(record, s);
          }}>
          <h2 className="mb-3 font-semibold">{t(`choice.${s}`)} <span className="text-muted-foreground tabular-nums">{rows.length}</span></h2>
          {rows.length ? <ul ref={settles} className="space-y-2"><Gradually>{rows.map(card)}</Gradually></ul> : <p className="rounded-lg border border-dashed p-4 text-center text-muted-foreground">{t('task.noneHere')}</p>}
        </section>;
      })}
    </div>}
  </Page>;
}
