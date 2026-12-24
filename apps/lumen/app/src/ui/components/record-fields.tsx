import { Pencil, Plus, Undo2 } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { type FormEvent, type KeyboardEvent, useId, useState } from 'react';
import type { RecordVersion } from '../../data/history-types';
import { LIMITS } from '../../domain/fields';
import { useI18n } from '../i18n';
import { caretToEnd, meansEdit } from '../lib/click-edit';
import { canGrow } from '../lib/grow-dataset';
import { type RecordDraft, recordDrafts } from '../lib/record-drafts';
import { isEmpty } from '../lib/record-values';
import { statusSaysDone } from '../lib/task-done';
import type { Collection, Field, StoredRecord } from '../types';
import { AddField } from './add-field';
import { FieldValue } from './field-value';
import { OpenField } from './open-field';

type Part = 'details' | 'body';
type Shown = { collection: Collection; record: StoredRecord; draft: RecordDraft; editing: ReadonlySet<string> };
export const isOpenField = (field: Field, { draft, editing }: Pick<Shown, 'draft' | 'editing'>) => editing.has(field.key) || field.key in draft.values;
/** The body is the record's long text; every other field is a detail. */
const inPart = (part: Part, field: Field) => (field.type === 'longtext') === (part === 'body');
/** Chosen rather than written: saved at once, and edited in the place of the value. */
const isChosen = ({ type }: Field) => type === 'choice' || type === 'boolean' || type === 'relation';

/** The fields of one part that have something to show. The name is above them. */
export function shownFields(part: Part, { collection, record, draft, editing }: Shown) {
  return collection.fields.slice(1)
    .filter((field) => inPart(part, field) && (isOpenField(field, { draft, editing })
      || (field.type === 'boolean' ? field.key !== 'done' || !statusSaysDone(collection.id, record.data) : !isEmpty(record.data[field.key]))));
}

/** The button that opens a field, which gets the keyboard back once the field closes. */
export const editButton = (id: string, key: string) => `${id}-${key}-edit`;

/** One part of the record's fields as they read. A click on a value, or its button, edits it in place. What is typed is kept until saved or discarded. */
export function RecordFields({ id, part, collection, record, draft, editing, sending, onEditing, onBack, onDone, versions, onSubmit }: {
  id: string; part: Part; collection: Collection; record: StoredRecord; draft: RecordDraft;
  editing: ReadonlySet<string>; onEditing: (key: string, on: boolean) => void;
  /** Being saved, so they already read as they will. */
  sending: ReadonlySet<string>;
  /** Leaves a field as it was. */
  onBack: (key: string) => void;
  /** Something was chosen in a field, or its list was left. */
  onDone: (key: string) => void;
  versions: RecordVersion[]; onSubmit: () => void;
}) {
  const { t, fieldLabel } = useI18n();
  /** The field that was opened last, so its list opens with it. */
  const [started, setStarted] = useState<string>();
  const isOpen = (field: Field) => isOpenField(field, { draft, editing }) && !(sending.has(field.key) && field.type !== 'longtext');
  const label = (field: Field) => versions[0]?.lens?.labels?.[field.key] ?? fieldLabel(collection, field);
  const edit = ({ key, type }: Field) => {
    setStarted(key);
    onEditing(key, true);
    // Their lists take the keyboard themselves.
    if (type === 'choice' || type === 'relation') return;
    requestAnimationFrame(() => {
      const box = document.getElementById(`${id}-${key}`);
      const input = box?.getAttribute('role') === 'group' ? box.querySelector<HTMLElement>('textarea,input') : box;
      input?.focus();
      if (input) caretToEnd(input);
    });
  };
  const shown = shownFields(part, { collection, record, draft, editing });
  // Everything without a value is offered with the details, the body too.
  const empty = part === 'details' ? collection.fields.slice(1).filter((field) => !isOpenField(field, { draft, editing }) && field.type !== 'boolean' && isEmpty(record.data[field.key])) : [];
  const grows = part === 'details' && canGrow(collection) && collection.fields.length < LIMITS.fields;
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
            const wide = field.type === 'longtext' || (open && !isChosen(field));
            const saved = record.data[field.key] ?? null;
            const clicks = !open && field.type !== 'longtext';
            const button = open
              ? <IconButton label={t('record.stopEdit', { field: name })} onClick={() => onBack(field.key)}><Undo2 aria-hidden="true" /></IconButton>
              : <IconButton id={editButton(id, field.key)} label={t('record.edit', { field: name })} onClick={() => edit(field)}><Pencil aria-hidden="true" /></IconButton>;
            return (
              <div key={field.key} className={`group/field -mx-2 rounded-lg px-2 text-sm [overflow-wrap:anywhere] ${wide ? 'space-y-1.5' : 'grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)_2rem] items-start gap-x-3'}`}>
                <dt className={`flex min-w-0 items-center gap-2 text-muted-foreground ${wide ? 'min-h-8' : 'py-1.5'}`}>
                  <span id={`${id}-${field.key}-name`} className={`min-w-0 ${wide ? 'mr-auto' : ''}`}>{name}</span>
                  {wide && button}
                </dt>
                <dd className={wide ? 'min-w-0' : `min-w-0 py-1.5 ${clicks ? '-mx-2 cursor-text whitespace-pre-wrap rounded-md px-2 hover:bg-muted/60' : ''}`}
                  onClick={clicks ? (event) => { if (meansEdit(event)) edit(field); } : undefined}>
                  {open
                    ? <OpenField id={`${id}-${field.key}`} name={name} collection={collection} record={record} field={field} draft={draft} start={started === field.key}
                        onTyped={(value) => { onEditing(field.key, true); recordDrafts.type(record.id, field.key, value, saved); }} onBack={() => onBack(field.key)} onDone={() => onDone(field.key)} />
                    : <FieldValue collection={collection} field={field} value={field.key in draft.values ? draft.values[field.key]! : saved} entry={record.id} record={record} />}
                </dd>
                {!wide && button}
              </div>
            );
          })}
        </dl>
      ) : <p className="text-muted-foreground text-sm">{t('record.noDetails')}</p>}
      {(empty.length > 0 || grows) && (
        <div className="flex flex-wrap gap-1.5">
          {empty.map((field) => (
            <Button key={field.key} id={editButton(id, field.key)} type="button" size="sm" variant="outline" className="h-7 max-w-full border-dashed text-muted-foreground" onClick={() => edit(field)}>
              <Plus aria-hidden="true" /><span className="truncate">{t('record.addValue', { field: label(field) })}</span>
            </Button>
          ))}
          {grows && <AddField collection={collection} onAdded={edit} />}
        </div>
      )}
    </form>
  );
}

export function IconButton({ id, label, onClick, children }: { id?: string; label: string; onClick: () => void; children: React.ReactNode }) {
  return <Button id={id} type="button" variant="ghost" size="icon" className="size-8 shrink-0 text-muted-foreground" aria-label={label} title={label} onClick={onClick}>{children}</Button>;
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
