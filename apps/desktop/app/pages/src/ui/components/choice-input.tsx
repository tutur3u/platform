import { Plus } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { toast } from '@tuturuuu/ui/sonner';
import { useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { canGrow, useGrowDataset } from '../lib/grow-dataset';
import type { Collection, Field } from '../types';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';

const NONE = '__none__';
const NEW = '__new__';

/** One of a field's options. In a dataset of the person's own, an option that is missing is added right here. */
export function ChoiceInput({ id, collection, field, value, start, compact, onChange, onDone }: {
  id?: string; collection: Collection; field: Field; value: string;
  /** Opens the list at once. */
  start?: boolean;
  /** In a table. */
  compact?: boolean;
  onChange: (value: string | null) => void;
  /** An option was chosen, or the list was left without. */
  onDone?: () => void;
}) {
  const { t, optionLabel, fieldLabel, errorMessage } = useI18n();
  const grow = useGrowDataset();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const wantsNew = useRef(false);
  const label = fieldLabel(collection, field);
  const add = async () => {
    if (saving || !name.trim()) return;
    // The dataset's own window lists options with commas in between.
    if (name.includes(',')) return void toast.error(t('new.optionComma'));
    setSaving(true);
    try {
      const option = await grow.option(collection.id, field.key, name);
      setAdding(false);
      setName('');
      onChange(option);
      onDone?.();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setSaving(false);
    }
  };
  if (adding) return (
    <div className="flex items-center gap-1.5" onBlur={(event) => {
      if (saving || name.trim() || event.currentTarget.contains(event.relatedTarget)) return;
      setAdding(false);
      onDone?.();
    }}>
      <Input id={id} autoFocus data-own-escape="" maxLength={80} aria-label={t('new.optionName', { field: label })} placeholder={t('new.optionHint')} className={compact ? 'h-8 min-w-32' : ''}
        value={name} onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); void add(); }
          else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setAdding(false); setName(''); onDone?.(); }
        }} />
      <Button type="button" size="sm" variant="outline" disabled={saving || !name.trim()} onClick={() => void add()}>{t('new.add')}</Button>
    </div>
  );
  return (
    <Select defaultOpen={start} value={value || (compact ? '' : NONE)} onValueChange={(next) => {
      if (next === NEW) { wantsNew.current = true; setAdding(true); } else onChange(next === NONE ? null : next);
    }} onOpenChange={(open) => {
      if (open) return;
      if (wantsNew.current) wantsNew.current = false; else onDone?.();
    }}>
      <SelectTrigger id={id} autoFocus={compact} aria-label={compact ? label : undefined} className={compact ? 'h-8 min-w-32' : 'w-full'}><SelectValue placeholder={t('input.choice')} /></SelectTrigger>
      {/* The same press of Enter would go on in the text field that comes next, and close it. */}
      <SelectContent onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault(); }}>
        <SelectItem value={NONE}>{t('input.choice')}</SelectItem>
        {field.options?.filter(Boolean).map((option) => <SelectItem key={option} value={option}>{optionLabel(collection, option)}</SelectItem>)}
        {canGrow(collection) && <SelectItem value={NEW} className="text-muted-foreground"><span className="flex items-center gap-2"><Plus aria-hidden="true" className="size-4" />{t('new.option')}</span></SelectItem>}
      </SelectContent>
    </Select>
  );
}
