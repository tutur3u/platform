import { Pencil, Plus, Undo2 } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { type FormEvent, type KeyboardEvent, useId, useState } from 'react';
import type { RecordVersion } from '../../data/history-types';
import { useI18n } from '../i18n';
import { conflicts, type RecordDraft, recordDrafts } from '../lib/record-drafts';
import { isEmpty } from '../lib/record-values';
import { statusSaysDone } from '../lib/task-done';
import { dayOfRecord } from '../../domain/repeat';
import type { Collection, Field, StoredRecord } from '../types';
import { FieldInput } from './field-input';
import { FieldValue } from './field-value';
import { TextChange } from './text-change';

type Part = 'details' | 'body';
type Shown = { collection: Collection; record: StoredRecord; draft: RecordDraft; editing: ReadonlySet<string> };
const isOpenField = (field: Field, { draft, editing }: Pick<Shown, 'draft' | 'editing'>) => editing.has(field.key) || field.key in draft.values;
/** The body is the record's long text; every other field is a detail. */
const inPart = (part: Part, field: Field) => (field.type === 'longtext') === (part === 'body');

/** The fields of one part that have something to show. */
export function shownFields(part: Part, { collection, record, draft, editing }: Shown) {
  // The name is above the details, so it is only a field here while it is edited.
  const [title, ...rest] = collection.fields;
  return (title && isOpenField(title, { draft, editing }) ? [title, ...rest] : rest)
    .filter((field) => inPart(part, field) && (isOpenField(field, { draft, editing })
      || (field.type === 'boolean' ? field.key !== 'done' || !statusSaysDone(collection.id, record.data) : !isEmpty(record.data[field.key]))));
}

/** One part of the record's fields as they read, each with its own edit button. What is typed is kept until saved or discarded. */
export function RecordFields({ id, part, collection, record, draft, editing, onEditing, versions, onSubmit }: {
  id: string; part: Part; collection: Collection; record: StoredRecord; draft: RecordDraft;
  editing: ReadonlySet<string>; onEditing: (key: string, on: boolean) => void;
  versions: RecordVersion[]; onSubmit: () => void;
}) {
  const { t, fieldLabel } = useI18n();
  const changed = new Set(conflicts(draft, record.data));
  const isOpen = (field: Field) => isOpenField(field, { draft, editing });
  const label = (field: Field) => versions[0]?.lens?.labels?.[field.key] ?? fieldLabel(collection, field);
  const edit = (key: string) => {
    onEditing(key, true);
    requestAnimationFrame(() => {
      const box = document.getElementById(`${id}-${key}`);
      (box?.getAttribute('role') === 'group' ? box.querySelector<HTMLElement>('textarea,input') : box)?.focus();
    });
  };
  const [title, ...rest] = collection.fields;
  const shown = shownFields(part, { collection, record, draft, editing });
  // Everything without a value is offered with the details, the body too.
  const empty = part === 'details' ? rest.filter((field) => !isOpen(field) && field.type !== 'boolean' && isEmpty(record.data[field.key])) : [];
  const keyboard = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey) || event.nativeEvent.isComposing) return;
    event.preventDefault();
    onSubmit();
  };
  return (
    <form id={part === 'details' ? id : `${id}:text`} noValidate className="space-y-4" onKeyDown={keyboard} onSubmit={(event: FormEvent) => { event.preventDefault(); onSubmit(); }}>
      {shown.length > 0 ? (
        <dl className="space-y-1">
          {shown.map((field) => {
            const name = label(field);
            const open = isOpen(field);
            const wide = field.type === 'longtext' || open;
            const saved = record.data[field.key] ?? null;
            return (
              <div key={field.key} className={`group/field -mx-2 rounded-lg px-2 text-sm [overflow-wrap:anywhere] ${wide ? 'space-y-1.5' : 'grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)_2rem] items-start gap-x-3'}`}>
                <dt className={`flex min-w-0 items-center gap-2 text-muted-foreground ${wide ? 'min-h-8' : 'py-1.5'}`}>
                  <span id={`${id}-${field.key}-name`} className={`min-w-0 ${wide ? 'mr-auto' : ''}`}>{name}</span>
                  {wide && (open
                    ? <IconButton label={t('record.stopEdit', { field: name })} onClick={() => { recordDrafts.drop(record.id, [field.key]); onEditing(field.key, false); }}><Undo2 aria-hidden="true" /></IconButton>
                    : <IconButton label={t('record.edit', { field: name })} onClick={() => edit(field.key)}><Pencil aria-hidden="true" /></IconButton>)}
                </dt>
                <dd className={wide ? 'min-w-0' : 'min-w-0 whitespace-pre-wrap py-1.5'} onDoubleClick={open || field.type === 'longtext' ? undefined : () => edit(field.key)}>
                  {open ? <>
                    <FieldInput id={`${id}-${field.key}`} collection={collection} field={field} entry={record.id} required={field === title} day={dayOfRecord(collection.id, record.data)}
                      value={field.key in draft.values ? draft.values[field.key]! : saved}
                      onChange={(value) => { onEditing(field.key, true); recordDrafts.type(record.id, field.key, value, saved); }} />
                    {changed.has(field.key) && (
                      <div role="status" className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-dynamic-yellow/40 bg-dynamic-yellow/10 p-2 text-xs">
                        {field.type === 'longtext' && !isEmpty(saved)
                          ? <div className="min-w-0 basis-full space-y-2"><p>{t('record.changedMeanwhile', { value: '' })}</p>
                            <TextChange before={String(draft.values[field.key] ?? '')} after={String(saved)} labels={{ before: t('record.yourText'), after: t('record.savedText') }} /></div>
                          : <span className="min-w-0 flex-1">{t('record.changedMeanwhile', { value: isEmpty(saved) ? t('record.empty') : '' })} <FieldValue collection={collection} field={field} value={saved} /></span>}
                        <Button type="button" size="sm" variant="outline" className="h-7" onClick={() => recordDrafts.drop(record.id, [field.key])}>{t('record.useThat')}</Button>
                      </div>
                    )}
                  </> : <FieldValue collection={collection} field={field} value={saved} entry={record.id} record={record} />}
                </dd>
                {!wide && <IconButton label={t('record.edit', { field: name })} onClick={() => edit(field.key)}><Pencil aria-hidden="true" /></IconButton>}
              </div>
            );
          })}
        </dl>
      ) : <p className="text-muted-foreground text-sm">{t('record.noDetails')}</p>}
      {empty.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {empty.map((field) => (
            <Button key={field.key} type="button" size="sm" variant="outline" className="h-7 max-w-full border-dashed text-muted-foreground" onClick={() => edit(field.key)}>
              <Plus aria-hidden="true" /><span className="truncate">{t('record.addValue', { field: label(field) })}</span>
            </Button>
          ))}
        </div>
      )}
    </form>
  );
}

export function IconButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return <Button type="button" variant="ghost" size="icon" className="size-8 shrink-0 text-muted-foreground" aria-label={label} title={label} onClick={onClick}>{children}</Button>;
}

/** Which fields are open for editing, apart from those with unsaved text, which always are. */
export function useEditing() {
  const [editing, setEditing] = useState<ReadonlySet<string>>(new Set());
  return {
    id: useId(), editing, stop: () => setEditing(new Set()),
    change: (key: string, on: boolean) => setEditing((before) => {
      if (before.has(key) === on) return before;
      const next = new Set(before);
      if (on) next.add(key); else next.delete(key);
      return next;
    }),
  };
}
