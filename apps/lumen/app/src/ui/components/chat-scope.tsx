import { Loading } from './loading';
import { ChevronDown, Layers, X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@tuturuuu/ui/command';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { ChatScope, ChatThread } from '../../chat/types';
import { api } from '../api';
import { chatQuery } from '../chat-api';
import { useI18n } from '../i18n';
import { type Answers, useLinkedText } from '../lib/scope-text';
import { mindStatusQuery } from '../mind-api';
import { collectionsQuery, titlesQuery } from '../queries';
import { CollectionIcon } from './collection-icon';

interface ScopeTitle {
  id: string;
  title: string | null;
  collectionId: string | null;
}

/** In the menu, before a dataset is chosen and after: whether records from other datasets go along, and the way to change it. */
export function LinkedNotice({ scope, linked, names, answers, disabled, onLinked }: Pick<ChatThread, 'scope' | 'linked'> & {
  names: string; answers: Answers; disabled?: boolean; onLinked?: (linked: boolean) => void;
}) {
  const { t } = useI18n();
  const text = useLinkedText({ scope, linked }, answers);
  return (
    <div className="border-b p-2 text-xs">
      <p className="wrap-anywhere text-muted-foreground">{text.whole(names) || text.before}</p>
      {onLinked && scope.kind === 'collections' && <Button type="button" size="sm" variant="outline" className="mt-2 h-auto min-h-8 w-full whitespace-normal py-1" disabled={disabled}
        onClick={() => onLinked(!linked)}>{t(linked ? 'ask.excludeLinked' : 'ask.includeLinked')}</Button>}
    </div>
  );
}

export function ChatScopePicker({ threadId, scope, linked: included, answers, change, onLinked, disabled, review }: {
  threadId: string;
  scope: ChatScope;
  /** Whether linked records from other datasets go along, for a chat that is limited to some. */
  linked?: boolean;
  /** Who answers next: the menu says where linked records go. */
  answers: Answers;
  change: (scope: ChatScope) => void;
  onLinked: (linked: boolean) => void;
  disabled: boolean;
  review?: () => void;
}) {
  const { t, collectionName, errorMessage } = useI18n();
  const client = useQueryClient();
  const collections = useQuery(collectionsQuery);
  const linked = useLinkedText({ scope, linked: included }, answers);
  const profile = useQuery(mindStatusQuery).data?.profileGoesAlong && scope.kind === 'records';
  const [open, setOpen] = useState(false);
  const [q, setQuery] = useState('');
  const titles = useQuery({ ...titlesQuery(q, undefined, 16), enabled: open });
  const records = useQuery({
    queryKey: ['titles', 'chat-scope', threadId, scope],
    queryFn: ({ signal }) => api<ScopeTitle[]>('/api/chat/' + encodeURIComponent(threadId) + '/scope-titles', { signal }),
    enabled: open && scope.kind === 'records',
    staleTime: 0,
    gcTime: 0,
  });
  const ready = scope.kind === 'all' || (collections.isSuccess && (scope.kind === 'collections' ||
    (records.isSuccess && !records.isFetching && records.data.length === scope.ids.length &&
      records.data.every((row, index) => row.id === scope.ids[index]))));
  const pick = (kind: 'collections' | 'records', id: string) => {
    if (disabled || (review && !ready)) return;
    const ids = scope.kind === kind ? scope.ids : [];
    if (!ids.includes(id)) change({ kind, ids: [...ids, id] });
    setOpen(false);
  };
  function remove(id: string) {
    if (scope.kind === 'all') return;
    const ids = scope.ids.filter((item) => item !== id);
    change(ids.length ? { kind: scope.kind, ids } : { kind: 'all' });
  }

  const names = scope.kind === 'collections' ? scope.ids.map((id) => {
    const item = collections.data?.find((entry) => entry.id === id);
    return { id, item, label: item ? collectionName(item) : collections.isPending ? '…' : t('chat.removedCollection') };
  }) : scope.kind === 'records' && ready ? (records.data ?? []).map(({ id, title, collectionId }) => {
    const item = collections.data?.find((entry) => entry.id === collectionId);
    const name = title === null ? t('studio.recordMissing') : title || t('records.untitled');
    return { id, item, label: name + (item ? ' · ' + collectionName(item) : '') };
  }) : [];
  const summary = scope.kind === 'records' ? t(profile ? 'ask.scopeSelectionProfile' : 'ask.scopeSelection', { n: scope.ids.length })
    : names.length ? names.map((item) => item.label).join(', ') : t('chat.allCollections');
  const whole = linked.whole(summary);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm" className={`min-w-0 max-w-full gap-1.5 text-muted-foreground ${profile || linked.short ? 'h-auto py-1' : ''}`}
          disabled={disabled} aria-label={t('chat.changeScope') + ': ' + (whole || summary)} title={whole || summary}>
          {names.length === 1 ? <CollectionIcon collection={names[0]!.item} /> : <Layers aria-hidden="true" />}
          {/* What goes along stands at the end, so this line wraps and is never cut. */}
          {linked.short ? <span className="min-w-0 text-left"><span className="block truncate">{summary}</span><span className="block whitespace-normal text-xs">{linked.short}</span></span>
            : <span className={profile ? 'whitespace-normal text-left' : 'truncate'}>{summary}</span>}
          <ChevronDown aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" aria-label={t('chat.scope')} className="max-h-(--radix-popover-content-available-height) w-80 max-w-[calc(100vw-2rem)] overflow-y-auto p-0">
        {scope.kind === 'records' && !ready && (
          <div className="p-2 text-sm" role="status">
            {records.isFetching || collections.isPending ? <Loading live={false} /> :
              <Button size="sm" variant="outline" onClick={async () => {
                await client.invalidateQueries({ queryKey: chatQuery(threadId).queryKey });
                void client.invalidateQueries({ queryKey: ['titles', 'chat-scope', threadId], type: 'active' });
                void client.invalidateQueries({ queryKey: collectionsQuery.queryKey });
              }}>{t('studio.scopeRefresh')}</Button>}
          </div>
        )}
        {scope.kind !== 'all' && (
          <div className="flex max-h-[35dvh] flex-wrap gap-1 overflow-y-auto border-b p-2">
            {names.map(({ id, item, label }) => (
              <Button key={id} type="button" size="sm" variant="secondary" className="h-auto max-w-full py-1 text-left"
                disabled={disabled} onClick={() => remove(id)} aria-label={t('chat.removeScope', { name: scope.kind === 'records' ? label + ' · ' + id.slice(0, 8) : label })}>
                <CollectionIcon collection={item} /><span className="min-w-0 whitespace-normal wrap-anywhere" title={id}>
                  {label}
                  {scope.kind === 'records' && <span className="block font-mono text-muted-foreground text-xs">{id.slice(0, 8)}</span>}
                </span><X aria-hidden="true" />
              </Button>
            ))}
            <Button type="button" size="sm" variant="ghost" disabled={disabled} onClick={() => change({ kind: 'all' })}>
              {t('chat.clearScope')}
            </Button>
          </div>
        )}
        <LinkedNotice scope={scope} linked={included} names={summary} answers={answers} disabled={disabled} onLinked={onLinked} />
        {review && <div className="border-b p-2">
          {scope.kind === 'all' && <p className="mb-2 text-sm">{summary}</p>}
          <Button type="button" size="sm" className="w-full" disabled={!ready || disabled}
            onClick={() => { review(); setOpen(false); }}>{t('studio.useScope')}</Button>
        </div>}
        <Command label={t('chat.findScope')} shouldFilter={false} className="h-auto">
          <CommandInput value={q} onValueChange={setQuery} placeholder={t('app.find')} />
          <CommandList>
            {collections.error || titles.error
              ? <p role="alert" className="p-3 text-destructive text-sm">{errorMessage(collections.error ?? titles.error)}</p>
              : collections.isPending || titles.isPending
                ? <Loading className="p-3" />
                : <CommandEmpty>{t('palette.empty')}</CommandEmpty>}
            <CommandGroup heading={t('chat.collections')}>
              {collections.data?.filter((item) => collectionName(item).toLowerCase().includes(q.toLowerCase())).map((item) => (
                <CommandItem key={item.id} value={item.id} title={collectionName(item)} onSelect={() => pick('collections', item.id)}>
                  <CollectionIcon collection={item} />
                  <span className="menu-label">{collectionName(item)}</span>
                </CommandItem>
              ))}
            </CommandGroup>
            <CommandGroup heading={t('chat.records')}>
              {titles.data?.map((item) => (
                <CommandItem key={item.id} value={item.id} title={item.title} onSelect={() => pick('records', item.id)}>
                  <span className="menu-label">{item.title || t('records.untitled')}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
