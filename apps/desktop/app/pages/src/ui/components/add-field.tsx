import { useQuery } from '@tanstack/react-query';
import { Plus } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { toast } from '@tuturuuu/ui/sonner';
import { type FormEvent, useState } from 'react';
import { FIELD_TYPES } from '../../domain/field-types';
import { useI18n } from '../i18n';
import { useGrowDataset } from '../lib/grow-dataset';
import { collectionsQuery } from '../queries';
import type { Collection, Field, FieldType } from '../types';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';

/** A field that is missing, added to the whole dataset without leaving the record. What is typed stays while the list is closed. */
export function AddField({ collection, onAdded }: { collection: Collection; onAdded: (field: Field) => void }) {
  const { t, collectionName, errorMessage } = useI18n();
  const grow = useGrowDataset();
  const collections = useQuery(collectionsQuery).data ?? [];
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [label, setLabel] = useState('');
  const [type, setType] = useState<FieldType>('text');
  const [options, setOptions] = useState('');
  const [target, setTarget] = useState('');
  const list = [...new Set(options.split(',').map((option) => option.trim()).filter(Boolean))];
  const ready = Boolean(label.trim()) && (type !== 'choice' || list.length > 0) && (type !== 'relation' || Boolean(target));
  const add = async (event: FormEvent) => {
    event.preventDefault();
    // React passes this on to the record's form around it, which has nothing to save yet.
    event.stopPropagation();
    if (!ready || saving) return;
    setSaving(true);
    try {
      const field = await grow.field(collection.id, { label: label.trim(), type, ...(type === 'choice' ? { options: list } : {}), ...(type === 'relation' ? { target } : {}) });
      setOpen(false);
      setLabel('');
      setType('text');
      setOptions('');
      setTarget('');
      onAdded(field);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" size="sm" variant="ghost" className="h-7 text-muted-foreground"><Plus aria-hidden="true" />{t('new.field')}</Button>
      </PopoverTrigger>
      <PopoverContent align="start" aria-label={t('new.field')} className="w-72">
        <form className="space-y-3" onSubmit={(event) => void add(event)} onKeyDown={(event) => { if (event.key === 'Enter') event.stopPropagation(); }}>
          <p className="text-muted-foreground text-xs">{t('new.fieldFor', { dataset: collectionName(collection) })}</p>
          <Input autoFocus maxLength={80} value={label} aria-label={t('dataset.fieldName')} placeholder={t('dataset.fieldNamePlaceholder')} onChange={(event) => setLabel(event.target.value)} />
          <Select value={type} onValueChange={(next) => setType(next as FieldType)}>
            <SelectTrigger aria-label={t('dataset.fieldType')} className="w-full"><SelectValue placeholder={t('dataset.fieldType')} /></SelectTrigger>
            <SelectContent>{FIELD_TYPES.map((item) => <SelectItem key={item} value={item}>{t(`type.${item}`)}</SelectItem>)}</SelectContent>
          </Select>
          {type === 'choice' && <Input value={options} aria-label={t('dataset.options')} placeholder={t('dataset.optionsPlaceholder')} onChange={(event) => setOptions(event.target.value)} />}
          {type === 'relation' && (
            <Select value={target || undefined} onValueChange={setTarget}>
              <SelectTrigger aria-label={t('dataset.linksTo')} className="w-full"><SelectValue placeholder={t('dataset.linksTo')} /></SelectTrigger>
              <SelectContent>{collections.map((item) => <SelectItem key={item.id} value={item.id}>{collectionName(item)}</SelectItem>)}</SelectContent>
            </Select>
          )}
          <Button type="submit" size="sm" disabled={!ready || saving}>{t('dataset.addField')}</Button>
        </form>
      </PopoverContent>
    </Popover>
  );
}
