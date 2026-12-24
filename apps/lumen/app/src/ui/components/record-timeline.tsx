import { useMutation, useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ArrowRight, BookOpen, FilePlus2, History, Link2, Pencil, RotateCcw, Trash2, Unlink } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useId, useState } from 'react';
import type { Author, FieldChange, LinkEntry, RecordTimeline as Timeline, TimelineEntry, VersionEntry } from '../../data/record-timeline-types';
import { type Field, relationIds } from '../../domain/fields';
import { plainText } from '../../domain/plain-text';
import { versionQuery } from '../data-api';
import { useI18n } from '../i18n';
import { useIncomingLabel } from '../learning-api';
import { kept, putBack } from '../lib/put-back';
import { isEmpty } from '../lib/record-values';
import { useInvalidate } from '../queries';
import type { Collection, LinkedRecord, RecordValue, StoredRecord } from '../types';
import { DateText, useDates } from './date-text';
import { FieldValue } from './field-value';
import { Loading } from './loading';
import { FirstText, TextChange } from './text-change';

const FIRST = 4;
/** A text this long is shown above its other version instead of beside it. */
const LONG = 120;

/** Who or what made a change, in words. Lumen says so when the data does not tell. */
export function useAuthor() {
  const { t } = useI18n();
  return (author: Author | null) => {
    if (!author) return t('who.unknown');
    if (author.who === 'user') return author.draft ? t('who.draft', { model: author.draft }) : t('who.user');
    if (author.who === 'model') return author.model ?? t('who.modelUnknown');
    return t(`who.${author.who}`);
  };
}

/** What happened to a record, newest first, with every earlier version one step away. */
export function RecordTimeline({ record, collection, pages, more, onOpen, onSource }: {
  record: StoredRecord; collection: Collection; pages: Timeline[];
  /** Reads older entries. Undefined when there are none. */
  more?: () => void;
  onOpen: (target: LinkedRecord) => void;
  onSource: (id: string) => void;
}) {
  const { t, errorMessage, fieldLabel } = useI18n();
  const invalidate = useInvalidate();
  const [count, setCount] = useState(FIRST);
  const entries = pages.flatMap((page) => page.entries);
  const names = Object.assign({}, ...pages.map((page) => page.names)) as Timeline['names'];
  const fields = new Map([...pages.flatMap((page) => page.oldFields), ...collection.fields].map((field) => [field.key, field]));
  const name = (key: string) => { const field = fields.get(key); return field ? fieldLabel(collection, field) : key; };
  const restore = useMutation({
    mutationFn: (body: { id: number; expect: number | null; undo?: boolean }) =>
      putBack<StoredRecord & { undo: { id: number; expect: number } | null }>(t, `/api/records/${record.id}/history/restore`, { id: body.id, expect: body.expect }),
    onSuccess: ({ undo }, { undo: undone }) => {
      if (undone) toast.success(t('timeline.restoreUndone'));
      else restored(undo);
    },
    onError: (error, body) => { if (body.undo && kept(error)) restored(body, errorMessage(error)); else toast.error(errorMessage(error)); },
    onSettled: () => invalidate(),
  });
  /** Says that a version is back, with Undo. */
  function restored(undo: { id: number; expect: number | null } | null, more?: string) {
    toast.success(t('timeline.restoreDone'), undo ? { duration: 10_000, description: more, action: { label: t('app.undo'), onClick: () => restore.mutate({ id: undo.id, expect: undo.expect, undo: true }) } } : undefined);
  }
  return (
    <div className="space-y-2">
      <ol className="relative space-y-4 before:absolute before:inset-y-2 before:left-3 before:w-px before:bg-border">
        {entries.slice(0, count).map((entry) => (
          <li key={`${entry.type}${entry.id}`} className="relative flex gap-3 text-sm">
            <EntryIcon entry={entry} />
            {entry.type === 'link'
              ? <LinkChange entry={entry} name={name} onOpen={onOpen} />
              : <VersionChange entry={entry} record={record} collection={collection} fields={fields} names={names} name={name} onSource={onSource} busy={restore.isPending}
                  onRestore={() => restore.mutate({ id: entry.id, expect: pages[0]!.latest })} />}
          </li>
        ))}
      </ol>
      {count < entries.length
        ? <Button type="button" size="sm" variant="ghost" onClick={() => setCount(entries.length)}>{t('timeline.more', { n: entries.length - count })}</Button>
        : more && <Button type="button" size="sm" variant="ghost" onClick={() => { setCount(Number.MAX_SAFE_INTEGER); more(); }}>{t('timeline.older')}</Button>}
    </div>
  );
}

function EntryIcon({ entry }: { entry: TimelineEntry }) {
  const Icon = entry.type === 'link' ? entry.added ? Link2 : Unlink
    : { created: FilePlus2, changed: Pencil, restored: RotateCcw, deleted: Trash2, lens: BookOpen, baseline: History, earliest: History }[entry.kind];
  return <span className="relative mt-0.5 grid size-6 shrink-0 place-content-center rounded-full border bg-background text-muted-foreground"><Icon aria-hidden="true" className="size-3.5" /></span>;
}

function Byline({ entry }: { entry: TimelineEntry }) {
  const { t } = useI18n();
  const author = useAuthor();
  const navigate = useNavigate();
  const chat = entry.type === 'version' ? entry.chat : undefined;
  // Older links did not keep who made them, so nothing is said about it.
  const who = [entry.type === 'link' && !entry.author ? '' : author(entry.author), entry.type === 'link' && entry.via ? t(`who.${entry.via}`) : ''].filter(Boolean).join(' ');
  return (
    <p className="text-muted-foreground text-xs">
      {who && <><span className="inline-block first-letter:uppercase">{who}</span> {chat === null ? `${t('who.chat')} ` : chat && <><button type="button" className="underline underline-offset-2"
        onClick={() => void navigate({ to: '/chat', search: { thread: chat.threadId } })}>{t('who.chat')}</button> </>}· </>}<DateText value={entry.ts} clock="minutes" />
    </p>
  );
}

function LinkChange({ entry, name, onOpen }: { entry: LinkEntry; name: (key: string) => string; onOpen: (target: LinkedRecord) => void }) {
  const { t } = useI18n();
  const incomingLabel = useIncomingLabel();
  const { other, incoming, added, baseline } = entry;
  const key = baseline ? incoming ? 'timeline.linkedFromBefore' : 'timeline.linkedBefore'
    : added ? incoming ? 'timeline.linkedFrom' : 'timeline.linked' : incoming ? 'timeline.unlinkedFrom' : 'timeline.unlinked';
  const [before, after] = t(key, { name: '\n' }).split('\n');
  const title = other.title || t('records.untitled');
  const label = entry.field ? incoming ? '' : name(entry.field) : incoming ? incomingLabel(entry.label) : entry.label;
  return (
    <div className="min-w-0 flex-1 space-y-0.5 [overflow-wrap:anywhere]">
      <p className="font-medium">{before}{other.deleted ? <span>{title} ({t('timeline.deletedRecord')})</span>
        : <button type="button" className="text-left underline underline-offset-2" onClick={() => onOpen(other)}>{title}</button>}{after}
        {label && <span className="font-normal text-muted-foreground"> · {label}</span>}</p>
      {entry.reason && <p>{t('timeline.reason', { reason: plainText(entry.reason) })}</p>}
      <Byline entry={entry} />
    </div>
  );
}

function VersionChange({ entry, record, collection, fields, names, name, onSource, onRestore, busy }: {
  entry: VersionEntry; record: StoredRecord; collection: Collection; fields: Map<string, Field>; names: Timeline['names']; name: (key: string) => string;
  onSource: (id: string) => void; onRestore: () => void; busy: boolean;
}) {
  const { t } = useI18n();
  const dates = useDates();
  const [asking, setAsking] = useState(false);
  const [open, setOpen] = useState(false);
  const id = useId();
  const { kind, changes } = entry;
  const first = kind === 'created' || kind === 'baseline' || kind === 'earliest';
  const when = dates.exact(entry.ts, 'minutes');
  const heading = kind === 'changed' ? changes.length === 1 ? t('timeline.changedOne', { field: name(changes[0]!.key) })
    : changes.length ? t('timeline.changedMany', { n: changes.length }) : t('timeline.changedNone')
    : kind === 'restored' ? entry.restoredFrom ? t('timeline.restored', { when: dates.exact(entry.restoredFrom, 'minutes') }) : t('timeline.restoredUnknown')
      : kind === 'lens' ? t('timeline.lens', { name: entry.lens?.name ?? '' }) : t(`timeline.${kind}`);
  return (
    <div className="min-w-0 flex-1 space-y-1.5 [overflow-wrap:anywhere]">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1 space-y-0.5"><p className="font-medium">{heading}</p><Byline entry={entry} /></div>
        {Boolean(entry.restores?.length) && !asking && (
          <Button type="button" size="sm" variant="ghost" className="h-7 shrink-0" aria-label={t('timeline.restoreLabel', { when })} onClick={() => setAsking(true)}>{t('timeline.restore')}</Button>
        )}
      </div>
      {entry.source && <button type="button" className="text-left text-muted-foreground text-xs underline underline-offset-2" onClick={() => onSource(entry.source!.id)}>
        {t('timeline.from', { title: entry.source.title || t('records.untitled') })}</button>}
      {asking && (
        <div role="group" aria-label={t('timeline.restoreLabel', { when })} className="space-y-2 rounded-lg border p-3">
          <p>{t('timeline.restoreHint', { fields: entry.restores!.map(name).join(', ') })}</p>
          <RestorePreview entry={entry} record={record} collection={collection} fields={fields} names={names} name={name} />
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" autoFocus disabled={busy} onClick={() => { setAsking(false); onRestore(); }}>{t('timeline.restoreNow')}</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setAsking(false)}>{t('app.cancel')}</Button>
          </div>
        </div>
      )}
      {first && changes.length > 0 && <button type="button" aria-expanded={open} aria-controls={id} className="text-muted-foreground text-xs underline underline-offset-2" onClick={() => setOpen(!open)}>
        {t(open ? 'timeline.hideValues' : 'timeline.showValues')}</button>}
      {kind !== 'deleted' && (!first || open) && changes.length > 0 && (
        <dl id={id} className="space-y-2">
          {changes.map((change) => <Change key={change.key} change={change} collection={collection} field={fields.get(change.key)} names={names}
            label={kind === 'changed' && changes.length === 1 ? undefined : name(change.key)} first={first} />)}
        </dl>
      )}
    </div>
  );
}

/** What the entry says now beside what it would say again. */
function RestorePreview({ entry, record, collection, fields, names, name }: {
  entry: VersionEntry; record: StoredRecord; collection: Collection; fields: Map<string, Field>; names: Timeline['names']; name: (key: string) => string;
}) {
  const { errorMessage } = useI18n();
  const version = useQuery(versionQuery(record.id, entry.id));
  if (version.error) return <p role="alert" className="text-destructive">{errorMessage(version.error)}</p>;
  if (!version.data) return <Loading />;
  return (
    <dl className="space-y-2">
      {entry.restores!.map((key) => <Change key={key} collection={collection} field={fields.get(key)} names={names} label={name(key)} first={false}
        change={{ key, before: record.data[key] ?? null, after: version.data.data[key] ?? null }} />)}
    </dl>
  );
}

function Change({ change, collection, field, names, label, first }: {
  change: FieldChange; collection: Collection; field?: Field; names: Timeline['names']; label?: string; first: boolean;
}) {
  const { t } = useI18n();
  const show = (value: RecordValue) => {
    if (isEmpty(value)) return <span className="text-muted-foreground">{t('record.empty')}</span>;
    if (field?.type === 'relation' && relationIds(value).every((id) => names[id])) return relationIds(value).map((id) => names[id]!.title || t('records.untitled')).join(', ');
    return field ? <FieldValue collection={collection} field={field} value={value} /> : String(value);
  };
  const long = field?.type === 'longtext' || String(change.before ?? '').length > LONG || String(change.after ?? '').length > LONG;
  const caption = label && <dt className="text-muted-foreground text-xs">{label}</dt>;
  if (first) return <div>{caption}<dd>{field?.type === 'longtext' && !isEmpty(change.after) ? <FirstText text={String(change.after)} /> : show(change.after)}</dd></div>;
  if (!long) {
    return (
      <div>{caption}<dd className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="sr-only">{t('timeline.before')}</span><span className="text-muted-foreground">{show(change.before)}</span>
        <ArrowRight aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="sr-only">{t('timeline.after')}</span><span>{show(change.after)}</span>
      </dd></div>
    );
  }
  return <div>{caption}<dd><TextChange before={String(change.before ?? '')} after={String(change.after ?? '')} plain={field?.type !== 'longtext'} /></dd></div>;
}
