import { Loading } from './loading';
import { useDebouncedValue } from '@tanstack/react-pacer';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Link2, MessageSquare, Plus, X } from '@tuturuuu/icons/lucide';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@tuturuuu/ui/command';
import { Input } from '@tuturuuu/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { toast } from '@tuturuuu/ui/sonner';
import { type FormEvent, useId, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { incomingLabel } from '../lib/link-words';
import { type RecordRelationship, relationshipApi, relationshipsQuery, useInvalidateLinks } from '../learning-api';
import { titlesQuery } from '../queries';
import type { LinkedRecord } from '../types';

const FILTER_FROM = 8;

/** Makes a direct link with a toast that opens the record or undoes it. */
export function useLinkRecords() {
  const { t, errorMessage } = useI18n();
  const invalidate = useInvalidateLinks();
  const navigate = useNavigate();
  return async (source: string, target: LinkedRecord, label = '', origin: 'user' | 'suggestion' = 'user') => {
    const name = target.title || t('records.untitled');
    try {
      const made = await relationshipApi.create({ sourceId: source, targetId: target.id, label, origin });
      await invalidate();
      if (!made.created) {
        toast.info(t('relationships.already', { name }));
        return made.relationship;
      }
      toast.success(t('relationships.linked', { name }), {
        action: {
          label: t('relationships.undo'),
          onClick: () => void relationshipApi.remove(made.relationship.id, made.relationship.updatedAt).then(invalidate, (error) => toast.error(errorMessage(error))),
        },
        cancel: {
          label: t('learning.open'),
          onClick: () => void navigate({ to: '/c/$collectionId', params: { collectionId: target.collectionId }, search: { record: target.id } }),
        },
      });
      return made.relationship;
    } catch (error) {
      toast.error(errorMessage(error));
      return null;
    }
  };
}

/** Direct links of a record: add one to any record with an optional label, rename, remove with undo. */
export function RelationshipEditor({ record, onOpen, alone }: {
  record: { id: string }; onOpen?: (target: LinkedRecord) => void;
  /** Nothing else links this record to another, so without a direct link it has none at all. */
  alone?: boolean;
}) {
  const { t, errorMessage } = useI18n();
  const navigate = useNavigate();
  const invalidate = useInvalidateLinks();
  const link = useLinkRecords();
  const query = useQuery(relationshipsQuery(record.id));
  const [filter, setFilter] = useState('');
  const all = query.data?.relationships ?? [];
  const none = alone && query.data && !all.length;
  const needle = filter.trim().toLocaleLowerCase();
  const shown = needle
    ? all.filter((item) => `${item.record.title} ${item.label}`.toLocaleLowerCase().includes(needle))
    : all;

  const remove = async (item: RecordRelationship) => {
    const name = item.record.title || t('records.untitled');
    try {
      await relationshipApi.remove(item.id);
      await invalidate();
      toast.success(t('relationships.removed', { name }), {
        action: {
          label: t('relationships.undo'),
          onClick: () => void relationshipApi.restore(item.id).then(invalidate, (error) => toast.error(errorMessage(error))),
        },
      });
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  return (
    <div className="space-y-1.5" data-relationship-editor="">
      <div className="flex flex-wrap items-center gap-1.5">
        {all.length > 0 && (
          <h3 className="flex items-center gap-1.5 font-medium text-muted-foreground text-xs">
            <Link2 className="size-3.5" aria-hidden="true" />
            {t('relationships.direct', { n: all.length })}
          </h3>
        )}
        {none && <p className="mr-1 text-muted-foreground text-sm">{t('relationships.empty')}</p>}
        <AddRelationship exclude={record.id} text={none ? t('relationships.linkTo') : undefined} onLink={(target, label) => void link(record.id, target, label)} />
        {all.length > FILTER_FROM && (
          <Input
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.preventDefault();
            }}
            placeholder={t('app.find')}
            aria-label={t('relationships.filter')}
            className="h-7 w-40"
          />
        )}
      </div>
      {shown.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {shown.map((item) => (
            <li key={item.id}>
              <RelationshipChip
                item={item}
                onOpen={() => onOpen ? onOpen(item.record) :
                  void navigate({ to: '/c/$collectionId', params: { collectionId: item.record.collectionId }, search: { record: item.record.id } })
                }
                onRemove={() => void remove(item)}
                onRename={async (label) => {
                  try {
                    await relationshipApi.relabel(item.id, label);
                    await invalidate();
                  } catch (error) {
                    toast.error(errorMessage(error));
                  }
                }}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function RelationshipChip({
  item,
  onOpen,
  onRemove,
  onRename,
}: {
  item: RecordRelationship;
  onOpen: () => void;
  onRemove: () => void;
  onRename: (label: string) => Promise<void>;
}) {
  const { t } = useI18n();
  const [editing, setEditing] = useState(false);
  const [label, setLabel] = useState(item.label);
  const name = item.record.title || t('records.untitled');
  const incoming = item.direction === 'in';
  const open = <button type="button" className="max-w-48 truncate" onClick={onOpen}>{name}</button>;
  const cancelled = useRef(false);
  const submit = async () => {
    if (!editing || cancelled.current) return;
    cancelled.current = true;
    setEditing(false);
    if (label.trim() !== item.label) await onRename(label.trim());
  };
  return (
    <Badge variant="secondary" className="gap-1 pr-1">
      {item.origin === 'learning' && <MessageSquare className="size-3 text-muted-foreground" aria-label={t('relationships.fromChat')} />}
      {/* The words are stored as the other record says them, so they are changed in that order. */}
      {editing && incoming && open}
      {editing ? (
        <input
          autoFocus
          value={label}
          maxLength={60}
          onChange={(event) => setLabel(event.target.value)}
          onBlur={() => void submit()}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              // The record panel is a form: Enter renames here instead of saving the record.
              event.preventDefault();
              void submit();
            } else if (event.key === 'Escape') {
              event.stopPropagation();
              cancelled.current = true;
              setLabel(item.label);
              setEditing(false);
            }
          }}
          placeholder={t('relationships.labelPlaceholder')}
          aria-label={t('relationships.rename', { name })}
          className="w-28 bg-transparent text-xs outline-none"
        />
      ) : (
        <button
          type="button"
          className="text-muted-foreground hover:text-foreground"
          title={t('relationships.rename', { name })}
          aria-label={t('relationships.rename', { name })}
          onClick={() => {
            cancelled.current = false;
            setEditing(true);
          }}
        >
          {incoming ? incomingLabel(item.label) || '←' : item.label || '→'}
        </button>
      )}
      {editing && incoming ? <span aria-hidden="true">→</span> : open}
      <button
        type="button"
        className="rounded-sm p-0.5 hover:bg-foreground/10"
        aria-label={t('relationships.remove', { name })}
        onClick={onRemove}
      >
        <X className="size-3" aria-hidden="true" />
      </button>
    </Badge>
  );
}

/** Search any record, then name the relationship or leave it unlabelled. */
export function AddRelationship({ exclude, onLink, text }: { exclude: string; text?: string; onLink: (target: LinkedRecord, label: string) => void }) {
  const { t } = useI18n();
  const ids = useId();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [label, setLabel] = useState('');
  const [target, setTarget] = useState<LinkedRecord | null>(null);
  const [search] = useDebouncedValue(typed, { wait: 150 });
  const options = useQuery({ ...titlesQuery(search, undefined, 30), enabled: open });
  const reset = (next: boolean) => {
    setOpen(next);
    if (!next) {
      setTarget(null);
      setLabel('');
      setTyped('');
    }
  };
  const submit = (event: FormEvent) => {
    // The popover renders in a portal, but React still bubbles its submit to the record form.
    event.preventDefault();
    event.stopPropagation();
    if (!target) return;
    onLink(target, label.trim());
    reset(false);
  };

  return (
    <Popover open={open} onOpenChange={reset}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" size="sm" className="h-7">
          <Plus aria-hidden="true" />
          {text ?? t('relationships.add')}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-80 p-0" align="start">
        {target ? (
          <form className="space-y-2 p-3" onSubmit={submit}>
            <Badge variant="secondary" className="max-w-full truncate">{target.title || t('records.untitled')}</Badge>
            <label htmlFor={`${ids}-label`} className="block font-medium text-xs">{t('relationships.label')}</label>
            <Input
              id={`${ids}-label`}
              autoFocus
              value={label}
              maxLength={60}
              onChange={(event) => setLabel(event.target.value)}
              placeholder={t('relationships.labelPlaceholder')}
            />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" size="sm" onClick={() => setTarget(null)}>{t('app.cancel')}</Button>
              <Button type="submit" size="sm">{t('relationships.save')}</Button>
            </div>
          </form>
        ) : (
          <Command label={t('relationships.search')} shouldFilter={false}>
            <CommandInput placeholder={t('app.find')} value={typed} onValueChange={setTyped} />
            <CommandList>
              <CommandEmpty>{options.isLoading ? <Loading live={false} className="px-3" /> : t('relationships.none')}</CommandEmpty>
              <CommandGroup>
                {(options.data ?? []).filter((item) => item.id !== exclude).map((item) => (
                  <CommandItem key={item.id} value={item.id} onSelect={() => setTarget(item)}>
                    <span className="truncate">{item.title || t('records.untitled')}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        )}
      </PopoverContent>
    </Popover>
  );
}
