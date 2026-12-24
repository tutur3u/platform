import { useQuery } from '@tanstack/react-query';
import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@tuturuuu/ui/dialog';
import { Label } from '@tuturuuu/ui/label';
import { type FormEvent, useId, useState } from 'react';
import { api } from '../api';
import { useI18n } from '../i18n';
import { useRelationshipWords } from '../lib/relationship-words';
import { collectionsQuery } from '../queries';
import type { LinkedRecord, StoredRecord } from '../types';
import { RecordPicker } from './record-picker';
import { useLinkRecords } from './relationship-editor';
import { SuggestInput } from './suggest-input';

/** Two records and what the first is to the second. */
export function NewRelationship({ from, name, onClose }: { from?: string; name?: string; onClose: () => void }) {
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-md"><Form from={from} name={name} onClose={onClose} /></DialogContent>
    </Dialog>
  );
}

function Form({ from, name, onClose }: { from?: string; name?: string; onClose: () => void }) {
  const { t } = useI18n();
  const id = useId();
  const link = useLinkRecords();
  const words = useRelationshipWords();
  const collections = useQuery(collectionsQuery).data;
  const opened = useQuery({ queryKey: ['record', from], enabled: Boolean(from), queryFn: () => api<StoredRecord>(`/api/records/${from}`) }).data;
  const title = collections?.find((item) => item.id === opened?.collectionId)?.fields[0]?.key;
  const [picked, setPicked] = useState<LinkedRecord>();
  const [second, setSecond] = useState<LinkedRecord>();
  const [label, setLabel] = useState('');
  const [saving, setSaving] = useState(false);
  // The record that is open is the first one until another is chosen.
  const first = picked ?? (opened && title ? { id: opened.id, collectionId: opened.collectionId, title: String(opened.data[title] ?? '') } : undefined);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!first || !second || saving) return;
    setSaving(true);
    if (await link(first.id, second, label.trim())) onClose();
    else setSaving(false);
  };
  return (
    <form className="space-y-4" onSubmit={(event) => void save(event)}>
      <DialogHeader>
        <DialogTitle>{t('new.relationshipTitle')}</DialogTitle>
        <DialogDescription>{t('new.relationshipHint')}</DialogDescription>
      </DialogHeader>
      <div className="space-y-2"><Label htmlFor={`${id}-first`}>{t('new.from')}</Label>
        <RecordPicker id={`${id}-first`} value={first} exclude={second?.id} start={from ? '' : name} onPick={setPicked} onUndone={(id) => setPicked((now) => now?.id === id ? undefined : now)} /></div>
      <div className="space-y-2"><Label htmlFor={`${id}-words`}>{t('relationships.label')}</Label>
        <SuggestInput id={`${id}-words`} options={words} value={label} maxLength={60} placeholder={t('relationships.labelPlaceholder')} aria-label={t('relationships.label')} onValueChange={setLabel} /></div>
      <div className="space-y-2"><Label htmlFor={`${id}-second`}>{t('new.to')}</Label>
        <RecordPicker id={`${id}-second`} value={second} exclude={first?.id} start={from ? name : ''} onPick={setSecond} onUndone={(id) => setSecond((now) => now?.id === id ? undefined : now)} /></div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>{t('app.cancel')}</Button>
        <Button type="submit" disabled={!first || !second || saving}>{t('relationships.save')}</Button>
      </DialogFooter>
    </form>
  );
}
