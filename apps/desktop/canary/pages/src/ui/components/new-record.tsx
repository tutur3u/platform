import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Label } from '@tuturuuu/ui/label';
import { toast } from '@tuturuuu/ui/sonner';
import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { LIMITS } from '../../domain/fields';
import { dayOfRecord } from '../../domain/repeat';
import { listField } from '../../domain/value-lists';
import { LIBRARY, PROFILES } from '../../mind/types';
import { api } from '../api';
import { hasPointer } from '../chat-keyboard';
import { useI18n } from '../i18n';
import { canGrow } from '../lib/grow-dataset';
import { moveDraft, newDraft } from '../lib/new-draft';
import { recordDrafts, useRecordDraft } from '../lib/record-drafts';
import { rememberDataset } from '../new-things';
import { collectionsQuery, useInvalidate } from '../queries';
import type { Collection, StoredRecord } from '../types';
import { AddField } from './add-field';
import { DatasetDialog } from './dataset-dialog';
import { FieldInput } from './field-input';
import { FrameButtons, FrameDescription, FrameTitle, OVER_TITLE } from './record-frame';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';

const NEW = '__new__';

/** The form for a new record. Its dataset can still be changed, and what was typed moves along. */
export function NewRecord({ collection: first, name, onCreated, onClose }: {
  collection: Collection; name?: string; onCreated: (record: StoredRecord) => void; onClose: () => void;
}) {
  const { t, fieldLabel, collectionName, errorMessage } = useI18n();
  const invalidate = useInvalidate();
  const client = useQueryClient();
  const formId = useId();
  const collections = useQuery(collectionsQuery).data ?? [];
  const [chosen, setChosen] = useState(first.id);
  const collection = collections.find((item) => item.id === chosen) ?? first;
  const key = newDraft(collection.id);
  const { values } = useRecordDraft(key);
  const [saving, setSaving] = useState(false);
  const [making, setMaking] = useState(false);
  const titleField = collection.fields[0];

  // A name typed just now starts a new record. Unsaved text from before is offered back instead of mixed in.
  const started = useRef(false);
  useEffect(() => {
    if (started.current || !titleField) return;
    started.current = true;
    if (name) {
      const kept = recordDrafts.get(key);
      if (Object.keys(kept.values).length) {
        recordDrafts.drop(key);
        toast.info(t('new.earlier', { name: String(kept.values[titleField.key] ?? '') || t('records.untitled') }), {
          action: { label: t('new.useEarlier'), onClick: () => recordDrafts.put(key, kept) }, duration: 12_000,
        });
      }
      recordDrafts.type(key, titleField.key, name, null);
    }
    // The frame takes the keyboard when it opens; the first field is where the writing starts.
    if (hasPointer()) requestAnimationFrame(() => document.getElementById(`${formId}-${titleField.key}`)?.focus({ preventScroll: true }));
    // Only what it opened with counts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const change = (id: string) => {
    if (id === NEW) { setMaking(true); return; }
    // A dataset made just now is there before this form is drawn again.
    const next = client.getQueryData(collectionsQuery.queryKey)?.find((item) => item.id === id);
    if (!next) return;
    moveDraft(recordDrafts, collection, next);
    setChosen(id);
  };
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      const created = await api<StoredRecord>(`/api/collections/${collection.id}/records`, { method: 'POST', body: { data: values } });
      recordDrafts.drop(key);
      rememberDataset(collection.id);
      onCreated(created);
      await invalidate();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setSaving(false);
    }
  };
  return (
    <>
      <header className="shrink-0 space-y-2 border-b px-5 py-4">
        <div className="flex items-center gap-1">
          <div className={`mr-auto min-w-0 ${OVER_TITLE}`}><FrameDescription>
            <Select value={collection.id} onValueChange={change} disabled={saving}>
              <SelectTrigger aria-label={t('new.dataset')} className="h-8 max-w-64"><SelectValue placeholder={t('new.dataset')} /></SelectTrigger>
              <SelectContent>{collections.filter(({ id }) => id === collection.id || (id !== LIBRARY && id !== PROFILES)).map((item) => <SelectItem key={item.id} value={item.id}>{collectionName(item)}</SelectItem>)}
                <SelectItem value={NEW} className="text-muted-foreground"><span className="flex items-center gap-2"><Plus aria-hidden="true" className="size-4" />{t('dataset.title')}</span></SelectItem></SelectContent>
            </Select>
          </FrameDescription></div>
          <FrameButtons />
        </div>
        <div className="mx-auto max-w-[48rem]"><FrameTitle>{t('new.recordTitle')}</FrameTitle></div>
      </header>
      <form key={collection.id} id={formId} data-record-scroll="" className="min-h-0 flex-1 overflow-y-auto px-5 py-4" noValidate onSubmit={(event) => void save(event)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey) || event.nativeEvent.isComposing) return;
          event.preventDefault();
          event.currentTarget.requestSubmit();
        }}><div className="mx-auto max-w-[48rem] space-y-5">
        {collection.fields.map((field, index) => (
          <div key={field.key} className={field.type === 'boolean' ? 'flex items-center gap-3' : 'space-y-2'}>
            <Label htmlFor={listField(collection.id, field.key) ? undefined : `${formId}-${field.key}`} className={field.type === 'boolean' ? 'order-2' : ''}>{fieldLabel(collection, field)}</Label>
            <FieldInput id={`${formId}-${field.key}`} collection={collection} field={field} day={dayOfRecord(collection.id, values)} required={index === 0 && field.type !== 'boolean'}
              value={values[field.key] ?? null} onChange={(value) => recordDrafts.type(key, field.key, value, null)} />
          </div>
        ))}
        {canGrow(collection) && collection.fields.length < LIMITS.fields && <AddField collection={collection} onAdded={({ key: added }) => requestAnimationFrame(() => document.getElementById(`${formId}-${added}`)?.focus())} />}
      </div></form>
      <DatasetDialog open={making} onOpenChange={setMaking} onCreated={change} />
      <footer className="flex shrink-0 justify-end gap-2 border-t px-5 py-3">
        <Button type="button" variant="outline" onClick={onClose}>{t('app.close')}</Button>
        <Button type="submit" form={formId} disabled={saving} title="⌘ ↵ / Ctrl ↵">{t('app.save')}</Button>
      </footer>
    </>
  );
}
