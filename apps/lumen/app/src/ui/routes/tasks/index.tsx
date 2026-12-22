import { Loading } from '../../components/loading';
import { useQuery } from '@tanstack/react-query';
import { useBlocker } from '@tanstack/react-router';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { useEffect, useRef, useState } from 'react';
import { ErrorState } from '../../components/error-state';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../components/single-line-select';
import { useI18n } from '../../i18n';
import { linksQuery, RECORD_PAGE, recordsQuery, useCreateRecords, useUpdateRecord } from '../../queries';
import type { RecordData, StoredRecord } from '../../types';
import { compare, due, localDay, move, priorities, priority, stage, stages, type Stage } from './model';

const collection = 'default-tasks';
const dragType = 'application/x-lumen-task';
const labels = {
  en: {
    finish: 'Save or cancel your edit before switching tasks or views.',
    tasks: 'Tasks', board: 'Board', list: 'List', title: 'Task title', add: 'Add task', save: 'Save', cancel: 'Cancel',
    todo: 'To do', in_progress: 'In progress', done: 'Done', priority: 'Priority', high: 'High', medium: 'Medium', low: 'Low',
    none: 'No priority', deadline: 'Due date', today: 'Due today', late: 'Overdue', more: 'Load more', empty: 'No tasks',
    hint: 'Drag a task or focus its title and press Alt + ← or → to move it.', status: 'Status', events: 'Linked events',
    saved: 'Saved', shown: 'Showing', untitled: 'Untitled task', failed: 'Could not confirm the saved status. Refresh and check the task.',
  },
  vi: {
    finish: 'Lưu hoặc hủy chỉnh sửa trước khi đổi công việc hoặc chế độ xem.',
    tasks: 'Công việc', board: 'Bảng', list: 'Danh sách', title: 'Tên công việc', add: 'Thêm việc', save: 'Lưu', cancel: 'Hủy',
    todo: 'Cần làm', in_progress: 'Đang làm', done: 'Hoàn tất', priority: 'Ưu tiên', high: 'Cao', medium: 'Vừa', low: 'Thấp',
    none: 'Không ưu tiên', deadline: 'Hạn chót', today: 'Đến hạn hôm nay', late: 'Quá hạn', more: 'Tải thêm', empty: 'Chưa có việc',
    hint: 'Kéo thẻ hoặc chọn tên công việc rồi nhấn Alt + ← hoặc → để di chuyển.', status: 'Trạng thái', events: 'Sự kiện liên kết',
    saved: 'Đã lưu', shown: 'Đang hiện', untitled: 'Chưa đặt tên', failed: 'Chưa xác nhận được trạng thái đã lưu. Vui lòng tải lại và kiểm tra.',
  },
};

function Events({ id }: { id: string }) {
  const { language, errorMessage } = useI18n();
  const links = useQuery(linksQuery(id));
  if (links.error) return <p role="alert">{errorMessage(links.error)}</p>;
  const events = links.data?.incoming.filter(link => link.field === 'tasks' && link.record.collectionId === 'default-events');
  return events?.length ? <p className="text-muted-foreground text-sm">{labels[language].events} · {events.map(link => link.record.title).join(', ')}</p> : null;
}

function Editor({ record, busy, save, cancel }: {
  record?: StoredRecord;
  busy: boolean;
  save: (data: RecordData) => Promise<boolean>;
  cancel?: () => void;
}) {
  const l = labels[useI18n().language];
  const [title, setTitle] = useState(String(record?.data.title ?? ''));
  const [level, setLevel] = useState<string>(priority(record?.data ?? {}) ?? 'none');
  const [date, setDate] = useState(String(record?.data.due_date ?? ''));
  const pending = !!record || !!title || level !== 'none' || !!date;
  useBlocker({
    shouldBlockFn: () => pending,
    enableBeforeUnload: pending,
  });
  function clearDraft() {
    setTitle('');
    setLevel('none');
    setDate('');
  }
  return <form className="flex flex-wrap items-center gap-2" onSubmit={async event => {
    event.preventDefault();
    if (!busy && title.trim() && await save({ title: title.trim(), priority: level === 'none' ? null : level, due_date: date || null })) {
      clearDraft();
    }
  }}>
    <Input className="min-w-32 flex-1" required disabled={busy} aria-label={l.title} placeholder={l.title} value={title} onChange={e => setTitle(e.target.value)} />
    <Select disabled={busy} value={level} onValueChange={setLevel}>
      <SelectTrigger aria-label={l.priority}><SelectValue placeholder={l.priority} /></SelectTrigger>
      <SelectContent>{(['none', ...priorities] as const).map(p => <SelectItem key={p} value={p}>{l[p]}</SelectItem>)}</SelectContent>
    </Select>
    <Input className="w-auto max-w-full" disabled={busy} type="date" aria-label={l.deadline} placeholder={l.deadline} value={date} onChange={e => setDate(e.target.value)} />
    <Button type="submit" disabled={busy || !title.trim()}>{record ? l.save : l.add}</Button>
    {(cancel || pending) && <Button type="button" variant="ghost" disabled={busy} onClick={cancel ?? clearDraft}>{l.cancel}</Button>}
    {!record && pending && <p role="status">{l.finish}</p>}
  </form>;
}

export function TasksView() {
  const { language, errorMessage, t } = useI18n();
  const l = labels[language];
  const [limit, setLimit] = useState(RECORD_PAGE);
  const query = useQuery(recordsQuery(collection, '', limit));
  const create = useCreateRecords(collection);
  const update = useUpdateRecord();
  const [board, setBoard] = useState(true);
  const [editing, setEditing] = useState<string>();
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [target, setTarget] = useState<Stage>();
  const [today, setToday] = useState(() => localDay(new Date()));
  const dragged = useRef<string | null>(null);
  const locked = useRef(false);
  const busy = create.isPending || update.isPending;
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
      const saved = record ? await update.mutateAsync({ id: record.id, data }) : (await create.mutateAsync([data]))[0];
      if (!saved || stage(saved.data) !== stage(data)) {
        setError(l.failed);
        return false;
      }
      if (record?.id === editing) setEditing(undefined);
      setNotice([l.saved, saved.data.title, l[stage(saved.data)]].join(' · '));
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
    const title = String(data.title || l.untitled);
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
          save={patch => persist(move({ ...data, ...patch }, current), record, true)} />
        <Events id={id} />
      </div> : <>
        <div className="min-w-0 flex-1 basis-44 space-y-1">
          <button type="button" id={'task-' + id} aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight"
            className="w-full cursor-grab break-words rounded-sm text-left font-semibold hover:underline focus-visible:ring-2 focus-visible:ring-ring"
            disabled={!canMove}
            onClick={() => setEditing(id)}
            onKeyDown={event => {
              if (!event.altKey || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
              event.preventDefault();
              const next = stages[stages.indexOf(current) + (event.key === 'ArrowLeft' ? -1 : 1)];
              if (next && canMove && !event.repeat) change(record, next);
            }}>{title}</button>
          {data.details && <p className="line-clamp-2 break-words text-muted-foreground text-sm">{data.details}</p>}
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            {level && <span className="rounded-md bg-muted px-2 py-1 font-medium text-foreground">{l[level]}</span>}
            {data.due_date && <time dateTime={String(data.due_date)} className={urgency === 'late' ? 'text-destructive' : ''}>
              {urgency && l[urgency] + ' · '}{data.due_date}
            </time>}
          </div>
        </div>
        <Select disabled={!canMove} value={current} onValueChange={value => {
          const next = stages.find(s => s === value);
          if (next) change(record, next);
        }}>
          <SelectTrigger aria-label={l.status + ' · ' + title}><SelectValue placeholder={l.status} /></SelectTrigger>
          <SelectContent>{stages.map(s => <SelectItem key={s} value={s}>{l[s]}</SelectItem>)}</SelectContent>
        </Select>
      </>}
    </li>;
  }

  return <div className="h-full space-y-4 overflow-auto p-4 text-sm md:p-6">
    <header className="flex flex-wrap items-center gap-2">
      <h1 className="mr-auto text-2xl font-semibold">{l.tasks}</h1>
      {([true, false] as const).map(mode => <Button key={String(mode)} size="sm" variant={board === mode ? 'default' : 'outline'}
        disabled={!!editing} aria-pressed={board === mode} onClick={() => setBoard(mode)}>{mode ? l.board : l.list}</Button>)}
    </header>
    <Editor busy={busy || !!editing} save={data => persist(move(data, 'todo'))} />
    <p className="text-muted-foreground">{editing ? l.finish : l.hint}</p>
    <p role="status" className="sr-only">{notice}</p>
    {error && <p role="alert" className="text-destructive">{error}</p>}
    {records.length < total && <div className="flex items-center gap-2">{l.shown} {records.length} / {total}
      {records.length >= limit && <Button variant="outline" disabled={query.isFetching} onClick={() => setLimit(limit + RECORD_PAGE)}>{l.more}</Button>}
    </div>}
    <div className={board ? 'grid gap-3 md:grid-cols-3' : 'space-y-4'}>
      {stages.map(s => {
        const rows = records.filter(r => stage(r.data) === s).sort((a, b) => compare(a.data, b.data));
        return <section key={s} aria-label={l[s]} className={target === s
          ? 'min-w-0 rounded-xl bg-accent p-3 ring-2 ring-ring' : 'min-w-0 rounded-xl bg-muted/50 p-3'}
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
          <h2 className="mb-3 font-semibold">{l[s]} <span className="text-muted-foreground tabular-nums">{rows.length}</span></h2>
          {rows.length ? <ul className="space-y-2">{rows.map(card)}</ul> : <p className="rounded-lg border border-dashed p-4 text-center text-muted-foreground">{l.empty}</p>}
        </section>;
      })}
    </div>
  </div>;
}
