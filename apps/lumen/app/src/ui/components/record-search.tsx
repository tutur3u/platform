import { useDebouncedValue } from '@tanstack/react-pacer';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Check, Plus } from '@tuturuuu/icons/lucide';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@tuturuuu/ui/command';
import { type KeyboardEvent, useEffect, useState } from 'react';
import { sameText } from '../../domain/same-text';
import { useI18n } from '../i18n';
import { nameIsEnough, useMakeNamed } from '../lib/named-record';
import { lastDataset } from '../new-things';
import { collectionsQuery, titlesQuery } from '../queries';
import type { Collection, LinkedRecord } from '../types';
import { CollectionIcon } from './collection-icon';
import { Loading } from './loading';

const NEW = 'new';

/**
 * Finds a record by its name. A name that is not there yet can be made on the spot: in the dataset that is asked for,
 * or in one that is chosen next.
 */
export function RecordSearch({ label, target, chosen, exclude, typed, onTyped, onPick, onUndone }: {
  label: string; /** Only records of this dataset. */ target?: string; chosen?: readonly string[]; exclude?: string;
  /** Kept outside, so closing the list by accident loses nothing. */
  typed: string; onTyped: (typed: string) => void;
  onPick: (record: LinkedRecord) => void;
  /** A record made here is taken back. */
  onUndone?: (id: string) => void;
}) {
  const { t, collectionName } = useI18n();
  const name = typed.trim();
  const [search] = useDebouncedValue(name, { wait: 150 });
  const collections = useQuery(collectionsQuery).data ?? [];
  const options = useQuery(titlesQuery(search, target, 30));
  const make = useMakeNamed();
  const [asking, setAsking] = useState(false);
  const [making, setMaking] = useState(false);
  const items = (options.data ?? []).filter((item) => item.id !== exclude);
  const place = target ? collections.find(({ id }) => id === target) : undefined;
  const last = lastDataset();
  const places = target ? (place && nameIsEnough(place) ? [place] : []) : collections.filter(nameIsEnough).sort((a, b) => Number(b.id === last) - Number(a.id === last));
  // Only an answer to exactly these words says that the name is missing.
  const settled = name === search && !options.isPlaceholderData && Boolean(options.data);
  const offered = Boolean(name) && settled && places.length > 0 && !items.some(({ title }) => sameText(title.trim(), name));
  // The best match is always the one Enter takes, also when it arrives after the others.
  const order = [...items.map(({ id }) => id), ...(offered ? [NEW] : [])].join(' ');
  const [value, setValue] = useState('');
  useEffect(() => setValue(order.split(' ')[0]!), [order]);
  // Enter pressed before the answer to these words arrived.
  const [entered, setEntered] = useState(false);
  const early = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing || settled || options.isError) return;
    event.preventDefault();
    setEntered(true);
  };
  useEffect(() => {
    if (!entered || !settled) return;
    setEntered(false);
    if (items[0]) onPick(items[0]); else if (offered) makeNew();
  });
  const create = async (collection: Collection) => {
    if (making) return;
    setMaking(true);
    const record = await make(collection, name, onUndone);
    setMaking(false);
    if (record) { setAsking(false); onPick(record); }
  };
  const makeNew = () => { if (place) void create(place); else setAsking(true); };
  if (asking && name) return (
    <Command key="where" label={t('new.where', { name })} shouldFilter={false}>
      <CommandInput autoFocus aria-label={t('new.name')} placeholder={t('new.name')} value={typed} onValueChange={onTyped} />
      <CommandList>
        <CommandGroup heading={t('new.where', { name })}>
          {places.map((item) => (
            <CommandItem key={item.id} value={item.id} disabled={making} onSelect={() => void create(item)}>
              <CollectionIcon collection={item} className="size-4 shrink-0 text-muted-foreground" /><span className="truncate">{collectionName(item)}</span>
            </CommandItem>
          ))}
          <CommandItem value="back" onSelect={() => setAsking(false)}><ArrowLeft aria-hidden="true" />{t('new.backToSearch')}</CommandItem>
        </CommandGroup>
      </CommandList>
    </Command>
  );
  return (
    <Command key="find" label={label} shouldFilter={false} value={value} onValueChange={setValue} onKeyDown={early}>
      <CommandInput autoFocus placeholder={t('app.find')} value={typed} onValueChange={(next) => { setAsking(false); setEntered(false); onTyped(next); }} />
      <CommandList>
        {!items.length && !offered && <CommandEmpty>{!settled ? <Loading live={false} className="px-3" /> : t('links.none')}</CommandEmpty>}
        <CommandGroup>
          {items.map((item) => {
            const collection = target ? undefined : collections.find(({ id }) => id === item.collectionId);
            return (
              <CommandItem key={item.id} value={item.id} onSelect={() => onPick(item)}>
                {target ? <Check className={chosen?.includes(item.id) ? 'opacity-100' : 'opacity-0'} /> : <CollectionIcon collection={collection} className="size-4 shrink-0 text-muted-foreground" />}
                <span className="min-w-0 flex-1 truncate">{item.title || t('records.untitled')}</span>
                {collection && <span className="max-w-24 shrink-0 truncate text-muted-foreground text-xs">{collectionName(collection)}</span>}
              </CommandItem>
            );
          })}
          {offered && (
            <CommandItem value={NEW} disabled={making} onSelect={makeNew}>
              <Plus aria-hidden="true" /><span className="min-w-0 flex-1 truncate">{t('new.make', { name })}</span>
              {place && <span className="max-w-24 shrink-0 truncate text-muted-foreground text-xs">{collectionName(place)}</span>}
            </CommandItem>
          )}
        </CommandGroup>
      </CommandList>
    </Command>
  );
}
