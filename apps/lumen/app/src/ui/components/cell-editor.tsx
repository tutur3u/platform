import { Checkbox } from '@tuturuuu/ui/checkbox';
import { DateInput } from './date-input';
import { Input } from '@tuturuuu/ui/input';
import { Textarea } from '@tuturuuu/ui/textarea';
import { startInLine } from '../../domain/value-lists';
import { valueList } from '../lib/value-list';
import { ValueBadges } from './value-chips';
import { isBirthday } from '../../domain/birthday';
import { isRepeat } from '../../domain/repeat';
import { BirthdayInput } from './birthday';
import { RepeatInput } from './repeat';
import { useDates } from './date-text';
import { FieldValue, useValueText } from './field-value';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';
import { holdLeaving } from '../lib/record-drafts';
import type { Changes } from '../lib/save-changes';
import type { Collection, Field, StoredRecord } from '../types';

const NONE = '__none__';

/**
 * One table cell. A yes/no value toggles in place; any other value is edited in place
 * on double-click or Enter, saved on Enter or leaving the cell, and dropped on Escape.
 * In a text of several lines, Shift+Enter starts a new one.
 * The first field opens the record.
 */
export function CellEditor({
  collection,
  field,
  record,
  primary,
  display,
  onOpen,
  onSave,
}: {
  collection: Collection;
  field: Field;
  record: StoredRecord;
  primary: boolean;
  display?: ReactNode;
  onOpen: () => void;
  /** The new value of this field, and the one it had when editing began. */
  onSave: (changes: Changes) => Promise<boolean>;
}) {
  const { t, fieldLabel, optionLabel } = useI18n();
  const valueText = useValueText();
  const dates = useDates();
  const value = record.data[field.key] ?? null;
  const [draft, setDraft] = useState<string | null>(null);
  const began = useRef(value);
  const label = fieldLabel(collection, field);

  const commit = async (text = draft) => {
    if (text === null) return;
    const next = text.trim() === '' ? null : text;
    setDraft(null);
    const base = began.current;
    if (next !== (base === null ? null : String(base))) await onSave({ changes: { [field.key]: next }, base: { [field.key]: base } });
  };
  // Scrolling far takes the row away without leaving the field first.
  const leave = useRef(commit);
  leave.current = commit;
  useEffect(() => () => void leave.current(), []);
  const typing = draft !== null;
  useEffect(() => typing ? holdLeaving() : undefined, [typing]);

  if (field.type === 'boolean') {
    return (
      <Checkbox
        aria-label={label}
        checked={value === true}
        onCheckedChange={(checked) => void onSave({ changes: { [field.key]: checked === true }, base: { [field.key]: value } })}
      />
    );
  }

  if (draft !== null) {
    const common = {
      autoFocus: true,
      'aria-label': label,
      className: 'h-8',
      onBlur: () => void commit(),
      onKeyDown: (event: React.KeyboardEvent) => {
        if (event.key === 'Enter' && !event.nativeEvent.isComposing && !(event.shiftKey && event.currentTarget instanceof HTMLTextAreaElement)) {
          event.preventDefault();
          void commit();
        } else if (event.key === 'Escape') {
          event.preventDefault();
          setDraft(null);
        }
      },
    };
    if (field.type === 'choice') {
      return (
        <Select defaultOpen value={draft} onValueChange={(next) => void commit(next === NONE ? '' : next)} onOpenChange={(open) => !open && setDraft(null)}>
          <SelectTrigger autoFocus aria-label={label} className="h-8 min-w-32"><SelectValue placeholder={t('input.choice')} /></SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE}>{t('input.choice')}</SelectItem>
            {field.options?.filter(Boolean).map((option) => <SelectItem key={option} value={option}>{optionLabel(collection, option)}</SelectItem>)}
          </SelectContent>
        </Select>
      );
    }
    if (field.type === 'text' && isBirthday(collection, field)) {
      return <BirthdayInput compact autoFocus label={label} value={draft} onChange={setDraft} onBlur={common.onBlur} onKeyDown={common.onKeyDown} />;
    }
    if (isRepeat(collection, field)) return <RepeatInput compact autoFocus label={label} value={draft} onChange={setDraft} onBlur={common.onBlur} onKeyDown={common.onKeyDown} />;
    if (field.type === 'date') return <DateInput {...common} className="h-8" value={draft} onChange={setDraft} />;
    // A single-line field takes every line break out of its text.
    if (field.type === 'longtext' || String(value ?? '').includes('\n')) {
      return <Textarea {...common} rows={4} className="max-h-60 min-h-20 min-w-48" value={draft} placeholder={t('input.longtext')} onChange={(event) => setDraft(event.target.value)} />;
    }
    return (
      <Input
        {...common}
        inputMode={field.type === 'number' ? 'decimal' : undefined}
        value={draft}
        placeholder={field.type === 'number' ? t('input.number') : t('input.text')}
        onChange={(event) => setDraft(event.target.value)}
      />
    );
  }

  const text = primary ? String(value ?? '') : field.type === 'longtext' ? startInLine(collection.id, field.key, String(value ?? ''), 300, { noHeadings: true, day: (day) => dates.exact(day) }) : valueText(collection, field, value);
  const list = primary || (field.type !== 'longtext' && field.type !== 'text') ? null : valueList(collection.id, field.key, value);
  // Relations are picked in the side panel, not typed as ids.
  const startEditing = () => {
    if (field.type === 'relation') return onOpen();
    began.current = value;
    setDraft(value === null ? '' : String(value));
  };

  if (primary) {
    return (
      <button
        type="button"
        className="row-title max-w-full truncate rounded-sm text-left font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onClick={onOpen}
        onDoubleClick={(event) => {
          event.preventDefault();
          startEditing();
        }}
        title={text}
      >
        {text || t('records.untitled')}
      </button>
    );
  }

  return (
    // A cell is a focus stop so that Enter can edit it from the keyboard.
    <div
      role="button"
      tabIndex={0}
      aria-label={t('records.editCell', { field: label })}
      className={`${list ? 'overflow-hidden' : 'line-clamp-1'} min-h-6 cursor-text leading-6 rounded-sm text-foreground/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${field.type === 'longtext' ? '' : '[&_time]:whitespace-nowrap'}`}
      title={text}
      onDoubleClick={startEditing}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === 'F2') {
          event.preventDefault();
          startEditing();
        }
      }}
    >
      {display ?? (list?.values.length ? <ValueBadges list={list} room={30} /> : field.type === 'longtext' ? text : <FieldValue collection={collection} field={field} value={value} />)}
    </div>
  );
}
