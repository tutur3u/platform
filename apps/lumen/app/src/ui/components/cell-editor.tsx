import { Checkbox } from '@tuturuuu/ui/checkbox';
import { Input } from '@tuturuuu/ui/input';
import { type ReactNode, useState } from 'react';
import { useI18n } from '../i18n';
import type { Collection, Field, RecordData, StoredRecord } from '../types';

/**
 * One table cell. A yes/no value toggles in place; any other value is edited in place
 * on double-click or Enter, saved on Enter or leaving the cell, and dropped on Escape.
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
  onSave: (data: RecordData) => Promise<boolean>;
}) {
  const { t, fieldLabel, optionLabel } = useI18n();
  const value = record.data[field.key] ?? null;
  const [draft, setDraft] = useState<string | null>(null);
  const label = fieldLabel(collection, field);

  if (field.type === 'boolean') {
    return (
      <Checkbox
        aria-label={label}
        checked={value === true}
        onCheckedChange={(checked) => void onSave({ ...record.data, [field.key]: checked === true })}
      />
    );
  }

  const commit = async () => {
    if (draft === null) return;
    const next = draft.trim() === '' ? null : draft;
    setDraft(null);
    if (next !== (value === null ? null : String(value))) await onSave({ ...record.data, [field.key]: next });
  };

  if (draft !== null) {
    const common = {
      autoFocus: true,
      'aria-label': label,
      className: 'h-8',
      onBlur: () => void commit(),
      onKeyDown: (event: React.KeyboardEvent) => {
        if (event.key === 'Enter' && !(field.type === 'longtext' && event.shiftKey)) {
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
        <select
          {...common}
          value={draft}
          className="h-8 w-full rounded-md border border-input bg-background px-2 text-sm"
          onChange={(event) => setDraft(event.target.value)}
        >
          <option value="">{t('input.choice')}</option>
          {field.options?.map((option) => (
            <option key={option} value={option}>
              {optionLabel(collection, option)}
            </option>
          ))}
        </select>
      );
    }
    return (
      <Input
        {...common}
        type={field.type === 'date' ? 'date' : 'text'}
        inputMode={field.type === 'number' ? 'decimal' : undefined}
        value={draft}
        placeholder={field.type === 'number' ? t('input.number') : t('input.text')}
        onChange={(event) => setDraft(event.target.value)}
      />
    );
  }

  const text = value === null ? '' : field.type === 'choice' ? optionLabel(collection, String(value)) : String(value);
  // Relations are picked in the side panel, not typed as ids.
  const startEditing = () => (field.type === 'relation' ? onOpen() : setDraft(value === null ? '' : String(value)));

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
      className="line-clamp-1 min-h-6 cursor-text rounded-sm text-foreground/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      title={text}
      onDoubleClick={startEditing}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === 'F2') {
          event.preventDefault();
          startEditing();
        }
      }}
    >
      {display ?? text}
    </div>
  );
}
