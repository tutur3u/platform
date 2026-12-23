import { useDebouncedValue } from '@tanstack/react-pacer';
import { useQuery } from '@tanstack/react-query';
import { Check, Plus, Undo2 } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@tuturuuu/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { type KeyboardEvent, useRef, useState } from 'react';
import { plainText, sameText } from '../../domain/same-text';
import { CONTACTS } from '../../mind/types';
import { useI18n } from '../i18n';
import { addPiece, cutNames, dropPiece, joinPieces, lineForText, lineForTitle, nameOf, noted, type Piece, readNames, unlink } from '../lib/linked-names';
import { collectionsQuery, titlesQuery } from '../queries';
import type { LinkedRecord } from '../types';
import { CollectionIcon } from './collection-icon';
import { Loading } from './loading';
import { Chips, NameChip, type NamedIn, useNamed } from './name-chip';
import { WikilinkInput, WikilinkTextarea } from './wikilink-textarea';

interface Shared { id: string; value: string; label: string; placeholder: string; disabled?: boolean; onChange: (value: string) => void; /** Where the text is saved. */ place?: NamedIn }

/** A text whose links show as names, with a chip below it for each of them. */
export function LinkedText({ id, value, label, placeholder, disabled, onChange, place, short, describedBy, named: called, onKeyDown, className = 'field-sizing-content min-h-9 resize-none text-base md:text-sm' }: Shared & {
  short?: boolean; describedBy?: string; className?: string;
  /** What the box is called when no label on the page belongs to it. */
  named?: string; onKeyDown?: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
}) {
  const { t } = useI18n();
  const { marks } = readNames(value);
  const named = useNamed(marks.map(({ title }) => title), place);
  const shared = { id, value, placeholder, readOnly: disabled, names: true, onValueChange: onChange, 'aria-describedby': describedBy, 'aria-label': called };
  return (
    <div className="min-w-0 space-y-1.5">
      {short ? <WikilinkInput {...shared} /> : <WikilinkTextarea {...shared} className={className} onKeyDown={onKeyDown} />}
      {marks.length > 0 && <Chips label={t('names.in', { field: label })}>
        {marks.map(({ title, shown }, index) => (
          <li key={`${index} ${title}`}><NameChip name={shown} record={named(title)} picture="dataset" disabled={disabled} removeLabel={t('names.unlink', { name: shown })} onRemove={() => onChange(unlink(value, index))} /></li>
        ))}
      </Chips>}
    </div>
  );
}

/** A piece on the page. `hidden` lines are empty: they stay in the text, and nothing is shown for them. */
interface Shown extends Piece { id: number; hidden: boolean }

/**
 * Key people or projects: a chip for each name and a box for every other line. The text itself changes only where the
 * person changes something.
 */
export function LinkedList({ id, value, label, placeholder, disabled, onChange, place, what }: Shared & { what: 'people' | 'projects' }) {
  const { t } = useI18n();
  const count = useRef(0);
  const cut = (text: string): Shown[] => cutNames(text).map((piece) => ({ ...piece, id: ++count.current, hidden: piece.kind === 'text' && !piece.raw.trim() }));
  const [pieces, setPieces] = useState(() => cut(value));
  // Another window, Fill or Undo changed it. What is typed here comes back as it was given and is left alone.
  if (joinPieces(pieces) !== value) setPieces(cut(value));
  /** What was removed last, for as long as nothing else changed. */
  const [gone, setGone] = useState<{ name: string; before: string; after: string }>();
  /** How a name was written before its note was typed into. */
  const began = useRef<Shown>(undefined);
  const root = useRef<HTMLDivElement>(null);
  const names = pieces.map(({ kind, raw }) => kind === 'name' ? nameOf(raw) : null);
  const named = useNamed(names.flatMap((name) => name ? [name.title] : []), place);
  const put = (next: Shown[]) => { setPieces(next); onChange(joinPieces(next)); };
  const change = (piece: Shown, next: Piece) => put(pieces.map((item) => item.id === piece.id ? { ...item, ...next } : item));
  const add = (raw: string) => put(addPiece(pieces, { kind: 'name', raw, end: '', id: ++count.current, hidden: false }));
  const remove = (index: number, name: string) => {
    const next = dropPiece(pieces, index);
    put(next);
    setGone({ name, before: value, after: joinPieces(next) });
    // The keyboard goes on to Undo, which stands where the list ends.
    requestAnimationFrame(() => root.current?.querySelector<HTMLElement>('[data-undo]')?.focus());
  };
  return (
    <div ref={root} role="group" aria-label={label} className="min-w-0 space-y-2">
      {names.some(Boolean) && <Chips label={label}>
        {pieces.map((piece, index) => {
          const name = names[index];
          return name && (
            <li key={piece.id}><NameChip name={name.shown} note={name.note} record={named(name.title)} picture={what === 'people' ? 'letters' : 'dataset'} disabled={disabled} removeLabel={t('names.remove', { name: name.shown })}
              onNote={(note) => {
                if (note === null) { if (began.current?.id === piece.id) change(piece, began.current); began.current = undefined; return; }
                if (began.current?.id !== piece.id) began.current = piece;
                change(piece, noted(began.current, note));
              }} onNoteEnd={() => { began.current = undefined; }} onRemove={() => remove(index, name.shown)} /></li>
          );
        })}
      </Chips>}
      {pieces.map((piece, index) => !names[index] && !piece.hidden && (
        <LinkedText key={piece.id} id={`${id}-${piece.id}`} value={piece.raw} label={t('names.text', { field: label })} named={t('names.text', { field: label })} placeholder={placeholder} disabled={disabled} place={place} onChange={(raw) => change(piece, { ...piece, raw })} />
      ))}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <AddName id={id} what={what} disabled={disabled} known={names.flatMap((name) => name ? [name.title] : [])} onAdd={add} />
        {!value.trim() && !gone && <span className="min-w-0 text-muted-foreground text-sm">{placeholder}</span>}
        {gone && gone.after === value && <span role="status" className="flex min-w-0 flex-wrap items-center text-muted-foreground text-xs"><span className="[overflow-wrap:anywhere]">{t('names.removed', { name: gone.name })}</span>
          <Button type="button" data-undo="" size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={disabled} aria-label={`${t('app.undo')}: ${gone.name}`} onClick={() => { onChange(gone.before); setGone(undefined); root.current?.querySelector<HTMLElement>('[data-add]')?.focus(); }}><Undo2 aria-hidden="true" />{t('app.undo')}</Button></span>}
      </div>
    </div>
  );
}

/** Finds a record to add by its name. A name without a record can be added too, and leads to one as soon as it exists. */
function AddName({ id, what, known, disabled, onAdd }: { id: string; what: 'people' | 'projects'; known: string[]; disabled?: boolean; onAdd: (line: string) => void }) {
  const { t, collectionName } = useI18n();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const asked = typed.split(',')[0]!.trim();
  const [search] = useDebouncedValue(asked, { wait: 150 });
  const collections = useQuery({ ...collectionsQuery, enabled: open }).data ?? [];
  const people = what === 'people';
  const contacts = useQuery({ ...titlesQuery(search, CONTACTS, 20), enabled: open && people });
  const others = useQuery({ ...titlesQuery(search, undefined, 30), enabled: open && (!people || Boolean(search)) });
  // People are contacts first, and a project is anything but one.
  const all = [...(people ? contacts.data ?? [] : []), ...(others.data ?? []).filter(({ collectionId }) => collectionId !== CONTACTS)].filter(({ title }) => lineForTitle(title));
  const wanted = plainText(asked);
  // An older answer stays until the next one is there, and must not offer what no longer fits.
  const items = all.filter(({ title }) => plainText(title).includes(wanted)).slice(0, 30);
  const has = (title: string) => known.some((name) => sameText(name, title.trim()));
  const reading = asked !== search || contacts.isFetching || others.isFetching;
  const line = lineForText(typed);
  /** What was typed after a comma is said about whoever is picked. */
  const said = line.slice(line.indexOf(']]') + 2);
  const label = t(people ? 'names.addPerson' : 'names.addProject');
  const pick = (next: string) => { onAdd(next); setTyped(''); };
  const place = ({ collectionId }: LinkedRecord) => collections.find((item) => item.id === collectionId);
  return (
    <Popover open={open} onOpenChange={(next) => { setOpen(next); if (!next) setTyped(''); }}>
      <PopoverTrigger asChild><Button id={id} data-add="" type="button" size="sm" variant="outline" className="h-8" disabled={disabled}><Plus aria-hidden="true" />{label}</Button></PopoverTrigger>
      <PopoverContent align="start" className="w-80 max-w-[calc(100vw-2rem)] p-0">
        <Command shouldFilter={false} label={label}>
          <CommandInput placeholder={t('app.find')} value={typed} onValueChange={setTyped} />
          <CommandList>
            {!items.length && (reading || !line) && <CommandEmpty>{reading ? <Loading live={false} className="px-3" /> : t('links.none')}</CommandEmpty>}
            <CommandGroup>
              {items.map((item) => {
                const collection = place(item);
                return (
                  <CommandItem key={item.id} value={item.id} disabled={has(item.title)} onSelect={() => pick(lineForTitle(item.title) + said)}>
                    {has(item.title) ? <Check aria-hidden="true" /> : <CollectionIcon collection={collection} className="size-4" />}
                    <span className="min-w-0 flex-1 truncate">{item.title}</span>
                    {collection && <span className="max-w-28 shrink-0 truncate text-muted-foreground text-xs">{collectionName(collection)}</span>}
                  </CommandItem>
                );
              })}
              {line && !reading && !has(asked) && !items.some(({ title }) => sameText(title.trim(), asked)) && (
                <CommandItem value="new" onSelect={() => pick(line)}><Plus aria-hidden="true" />
                  <span className="min-w-0"><span className="block truncate">{t('names.new', { name: readNames(line).text })}</span>{!items.length && <span className="block text-muted-foreground text-xs">{t('names.newHint')}</span>}</span>
                </CommandItem>
              )}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
