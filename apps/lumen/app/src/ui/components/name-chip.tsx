import { useQueries, useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Pencil, X } from '@tuturuuu/icons/lucide';
import { Input } from '@tuturuuu/ui/input';
import { type ReactNode, useState } from 'react';
import { sameText } from '../../domain/same-text';
import { useI18n } from '../i18n';
import { initialsOf } from '../lib/linked-names';
import { collectionsQuery, titlesQuery } from '../queries';
import type { LinkedRecord } from '../types';
import { CollectionIcon } from './collection-icon';

/** The record each title leads to. One that leads to none or to several has no entry, so nothing is guessed. */
export function useNamed(titles: readonly string[], except?: string): (title: string) => LinkedRecord | undefined {
  const all = [...new Set(titles)];
  const found = useQueries({ queries: all.map((title) => ({ ...titlesQuery(title, undefined, 8), placeholderData: undefined })) });
  const named = new Map(all.flatMap((title, index) => {
    const same = (found[index]?.data ?? []).filter((item) => item.id !== except && sameText(item.title.trim(), title));
    return same.length === 1 ? [[title, same[0]!]] : [];
  }));
  return (title) => named.get(title);
}

const small = 'inline-flex size-6 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-foreground/10 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50';

/** A name from a text: its picture, what is said about it, and ways to open, change and remove it. */
export function NameChip({ name, record, note, picture, removeLabel, disabled, onNote, onNoteEnd, onRemove }: {
  name: string; record?: LinkedRecord; note?: string;
  /** The first letters of a person, or the icon of the dataset the record is in. */
  picture: 'letters' | 'dataset';
  removeLabel?: string; disabled?: boolean;
  /** Called with every letter, so leaving the page loses nothing, and with null to go back to what it was. */
  onNote?: (note: string | null) => void;
  onNoteEnd?: () => void;
  /** Without it the chip is only read. */
  onRemove?: () => void;
}) {
  const { t } = useI18n();
  const collections = useQuery({ ...collectionsQuery, enabled: picture === 'dataset' }).data;
  const [typing, setTyping] = useState<string>();
  // Enter and Escape bring the keyboard back to the button that opened the box.
  const [closed, setClosed] = useState(false);
  // While it is only read, a long name takes more lines, so nothing of it is hidden.
  const cut = onRemove ? 'truncate' : '[overflow-wrap:anywhere]';
  const label = <span className={`${cut} font-medium`}>{name}</span>;
  const noteName = t('names.note', { name });
  return (
    <span className={`inline-flex max-w-full items-center gap-1 border bg-background py-0.5 pl-1 text-sm ${onRemove ? 'rounded-full pr-1' : 'rounded-2xl pr-2.5'}`}>
      <span aria-hidden="true" className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-muted font-medium text-[0.625rem] text-muted-foreground">
        {picture === 'letters' ? initialsOf(name) : <CollectionIcon collection={collections?.find(({ id }) => id === record?.collectionId)} className="size-3.5" />}
      </span>
      {record ? <Link to="/c/$collectionId" params={{ collectionId: record.collectionId }} search={{ record: record.id }} title={name} className="inline-flex min-w-0 rounded-sm underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring">{label}</Link>
        : <span title={name} className="inline-flex min-w-0">{label}</span>}
      {typing !== undefined && onNote ? (
        <Input autoFocus data-own-escape="" aria-label={noteName} placeholder={t('names.noteHint')} className="h-7 w-40 min-w-0" value={typing}
          onChange={(event) => { setTyping(event.target.value); onNote(event.target.value); }}
          onBlur={() => { setTyping(undefined); onNoteEnd?.(); }}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' && event.key !== 'Escape' || event.nativeEvent.isComposing) return;
            // Closes the box, not the page around it.
            event.preventDefault();
            event.stopPropagation();
            if (event.key === 'Escape') onNote(null);
            setClosed(true);
            setTyping(undefined);
            onNoteEnd?.();
          }} />
      ) : note && <span title={note} className={`min-w-0 ${cut} text-muted-foreground`}>{note}</span>}
      {onNote && typing === undefined && <button type="button" autoFocus={closed} className={small} disabled={disabled} aria-label={noteName} title={noteName} onClick={() => { setClosed(false); setTyping(note ?? ''); }}><Pencil aria-hidden="true" className="size-3" /></button>}
      {onRemove && <button type="button" data-remove="" className={small} disabled={disabled} aria-label={removeLabel} title={removeLabel} onClick={onRemove}><X aria-hidden="true" className="size-3.5" /></button>}
    </span>
  );
}

/** Chips beside each other, as a list for screen readers. */
export function Chips({ label, children }: { label: string; children: ReactNode }) {
  return <ul aria-label={label} className="flex min-w-0 flex-wrap gap-1.5 [&>li]:min-w-0 [&>li]:max-w-full">{children}</ul>;
}
