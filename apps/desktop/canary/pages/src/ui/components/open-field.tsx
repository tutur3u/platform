import { Button } from '@tuturuuu/ui/button';
import type { KeyboardEvent } from 'react';
import { dayOfRecord } from '../../domain/repeat';
import { useI18n } from '../i18n';
import { conflicts, type RecordDraft, recordDrafts } from '../lib/record-drafts';
import { isEmpty } from '../lib/record-values';
import type { Collection, Field, RecordValue, StoredRecord } from '../types';
import { FieldInput } from './field-input';
import { FieldValue } from './field-value';
import { RelationCell } from './relation-cell';
import { TextChange } from './text-change';

/** One field of a record while it is edited. Escape goes back, except in a long text, where it is too easily pressed. */
export function OpenField({ id, name, collection, record, field, draft, start, onTyped, onBack, onDone }: {
  id: string; name: string; collection: Collection; record: StoredRecord; field: Field; draft: RecordDraft;
  /** It was opened just now, so a list to choose from is open at once. */
  start?: boolean;
  onTyped: (value: RecordValue) => void;
  onBack: () => void;
  /** Something was chosen, or the list was left without. */
  onDone: () => void;
}) {
  const { t } = useI18n();
  const saved = record.data[field.key] ?? null;
  const typed = field.key in draft.values;
  const long = field.type === 'longtext';
  const keyboard = (event: KeyboardEvent<HTMLElement>) => {
    // A calendar or list that is open in front is not inside this element, and closes on its own.
    if (long || event.key !== 'Escape' || event.nativeEvent.isComposing || !event.currentTarget.contains(event.target as Node)) return;
    event.preventDefault();
    onBack();
  };
  return (
    <div role={long ? undefined : 'group'} aria-label={long ? undefined : name} data-own-escape={long ? undefined : ''} onKeyDown={keyboard}>
      {field.type === 'relation' && start && !typed
        ? <RelationCell field={field} label={name} value={saved} onDone={(value) => { onTyped(value); onDone(); }} />
        : <FieldInput id={id} collection={collection} field={field} entry={record.id} required={field === collection.fields[0]} day={dayOfRecord(collection.id, record.data)}
            value={typed ? draft.values[field.key]! : saved} start={start} onChange={onTyped} onDone={onDone} />}
      {conflicts(draft, record.data).includes(field.key) && (
        <div role="status" className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-dynamic-yellow/40 bg-dynamic-yellow/10 p-2 text-xs">
          {long && !isEmpty(saved)
            ? <div className="min-w-0 basis-full space-y-2"><p>{t('record.changedMeanwhile', { value: '' })}</p>
              <TextChange before={String(draft.values[field.key] ?? '')} after={String(saved)} labels={{ before: t('record.yourText'), after: t('record.savedText') }} /></div>
            : <span className="min-w-0 flex-1">{t('record.changedMeanwhile', { value: isEmpty(saved) ? t('record.empty') : '' })} <FieldValue collection={collection} field={field} value={saved} /></span>}
          <Button type="button" size="sm" variant="outline" className="h-7" onClick={() => recordDrafts.drop(record.id, [field.key])}>{t('record.useThat')}</Button>
        </div>
      )}
    </div>
  );
}
