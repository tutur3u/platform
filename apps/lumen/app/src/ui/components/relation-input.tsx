import { useQuery } from '@tanstack/react-query';
import { Plus, X } from '@tuturuuu/icons/lucide';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { useEffect, useRef, useState } from 'react';
import { relationIds } from '../../domain/fields';
import { useI18n } from '../i18n';
import { titlesQuery } from '../queries';
import type { Field, RecordValue } from '../types';
import { RecordSearch } from './record-search';

/** Titles of a relation's target collection, by id, for chips. */
export function useTitleMap(collectionId: string | undefined) {
  const query = useQuery({ ...titlesQuery('', collectionId, 5_000), enabled: Boolean(collectionId) });
  return new Map((query.data ?? []).map((item) => [item.id, item.title]));
}

/** Picks records of the relation's target collection; the value is their ids, comma-separated. */
export function RelationInput({
  id,
  field,
  value,
  onChange,
}: {
  id: string;
  field: Field;
  value: RecordValue;
  onChange: (value: RecordValue) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const ids = relationIds(value);
  const titles = useTitleMap(field.target);
  const set = (next: string[]) => onChange(next.length ? next.join(',') : null);
  // A record made here can be taken back later, from the message. What is chosen by then counts.
  const now = useRef<{ ids: string[]; set: (next: string[]) => void }>(undefined);
  useEffect(() => { now.current = { ids, set }; });
  useEffect(() => () => { now.current = undefined; }, []);
  const toggle = (target: string) => {
    const chosen = now.current?.ids ?? ids;
    set(chosen.includes(target) ? chosen.filter((item) => item !== target) : [...chosen, target]);
  };

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {ids.map((target) => (
        <Badge key={target} variant="secondary" className="gap-1 pr-1">
          {titles.get(target) || t('records.untitled')}
          <button
            type="button"
            className="rounded-sm p-0.5 hover:bg-foreground/10"
            aria-label={t('links.remove', { name: titles.get(target) || t('records.untitled') })}
            onClick={() => toggle(target)}
          >
            <X className="size-3" />
          </button>
        </Badge>
      ))}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button id={id} type="button" variant="outline" size="sm">
            <Plus />
            {t('links.add')}
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-72 p-0" align="start">
          <RecordSearch label={t('links.search')} target={field.target} chosen={ids} typed={typed} onTyped={setTyped}
            onPick={(item) => { toggle(item.id); setTyped(''); }} onUndone={(target) => { if (now.current?.ids.includes(target)) now.current.set(now.current.ids.filter((item) => item !== target)); }} />
        </PopoverContent>
      </Popover>
    </div>
  );
}

/** A relation value in the table: the linked records' titles. */
export function RelationChips({ field, value }: { field: Field; value: RecordValue }) {
  const titles = useTitleMap(field.target);
  const ids = relationIds(value);
  if (!ids.length) return null;
  return (
    <span className="flex flex-wrap gap-1 overflow-hidden">
      {ids.map((target) => (
        <Badge key={target} variant="secondary" className="shrink-0">
          {titles.get(target) ?? '…'}
        </Badge>
      ))}
    </span>
  );
}
