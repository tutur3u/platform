import { Loading } from './loading';
import { useDebouncedValue } from '@tanstack/react-pacer';
import { useQuery } from '@tanstack/react-query';
import { Check, Plus, X } from '@tuturuuu/icons/lucide';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@tuturuuu/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { useState } from 'react';
import { relationIds } from '../../domain/fields';
import { useI18n } from '../i18n';
import { titlesQuery } from '../queries';
import type { Field, RecordValue } from '../types';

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
  const [search] = useDebouncedValue(typed, { wait: 150 });
  const ids = relationIds(value);
  const titles = useTitleMap(field.target);
  const options = useQuery({ ...titlesQuery(search, field.target, 30), enabled: open && Boolean(field.target) });
  const set = (next: string[]) => onChange(next.length ? next.join(',') : null);
  const toggle = (target: string) => set(ids.includes(target) ? ids.filter((item) => item !== target) : [...ids, target]);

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
          <Command label={t('links.search')} shouldFilter={false}>
            <CommandInput placeholder={t('app.find')} value={typed} onValueChange={setTyped} />
            <CommandList>
              <CommandEmpty>{options.isLoading ? <Loading live={false} className="px-3" /> : t('links.none')}</CommandEmpty>
              <CommandGroup>
                {(options.data ?? []).map((item) => (
                  <CommandItem key={item.id} value={item.id} onSelect={() => toggle(item.id)}>
                    <Check className={ids.includes(item.id) ? 'opacity-100' : 'opacity-0'} />
                    <span className="truncate">{item.title || t('records.untitled')}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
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
