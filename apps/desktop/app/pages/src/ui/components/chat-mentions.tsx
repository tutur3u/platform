import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { MessagesSquare } from '@tuturuuu/icons/lucide';
import { cn } from '@tuturuuu/utils/format';
import { type KeyboardEvent, type ReactNode, type RefObject, useState } from 'react';
import type { ChatScope } from '../../chat/types';
import type { TagFoundRecord, TagSearch } from '../../chat-tags/search';
import type { ChatTag } from '../../chat-tags/types';
import { rank, readQuery } from '../../find/match';
import { api } from '../api';
import { useI18n } from '../i18n';
import { type BoxTag, labelFor, mentionAt, tidyName } from '../lib/box-tags';
import { inScope } from '../lib/tag-scope';
import { collectionsQuery } from '../queries';
import { CollectionIcon } from './collection-icon';
import './chat-commands.css';

const DATASETS = 4;
const CHATS = 4;
interface Option { key: string; tag: ChatTag; name: string; /** Where it is. */ at?: string; dataset?: string; icon: ReactNode; /** Not in the datasets of this chat. */ outside: boolean }
interface Group { name: 'records' | 'datasets' | 'files' | 'people' | 'chats'; options: Option[] }

const searchQuery = (q: string) => ({ queryKey: ['find-tags', q], staleTime: 5_000, queryFn: ({ signal }: { signal: AbortSignal }) => api<TagSearch>(`/api/find/tags?${new URLSearchParams({ q })}`, { signal }) });

/** What fits the name behind the @. Nothing while no name is being written, and `waits` until the first answer is there. */
function useFound(query: string | undefined, scope: ChatScope | undefined, chat: string | undefined): { groups: Group[]; waits: boolean } {
  const { t, collectionName } = useI18n();
  const on = query !== undefined;
  const { data, isPending, isError } = useQuery({ ...searchQuery(query?.trim() ?? ''), enabled: on, placeholderData: keepPreviousData });
  const collections = useQuery({ ...collectionsQuery, enabled: on }).data ?? [];
  if (!on || !data || isError) return { groups: [], waits: on && isPending && !isError };
  const read = readQuery(query);
  const record = ({ id, title, collectionId }: TagFoundRecord): Option => {
    const collection = collections.find((item) => item.id === collectionId);
    const tag = { type: 'record', id } as const;
    return { key: `record ${id}`, tag, name: tidyName(title) || t('records.untitled'), at: collection && collectionName(collection), dataset: collectionId, icon: <CollectionIcon collection={collection} />, outside: !inScope(scope, tag, collectionId) };
  };
  const datasets = collections.flatMap((collection, index) => {
    const name = collectionName(collection);
    const fits = read.words.length ? Math.min(...[name, collection.name].map((each) => rank(read, each) ?? Infinity)) : 0;
    return fits === Infinity || (!read.words.length && query.trim()) ? [] : [{ collection, name, fits, index }];
  }).sort((a, b) => a.fits - b.fits || (read.words.length ? 0 : b.collection.updatedAt - a.collection.updatedAt) || a.index - b.index).slice(0, DATASETS)
    .map(({ collection, name }): Option => { const tag = { type: 'dataset', id: collection.id } as const;
      return { key: `dataset ${collection.id}`, tag, name: tidyName(name) || t('page.dataset'), icon: <CollectionIcon collection={collection} />, outside: !inScope(scope, tag) }; });
  // A chat about some records reads no other chat.
  const chats = scope && scope.kind !== 'all' ? [] : data.chats.filter(({ id }) => id !== chat).slice(0, CHATS)
    .map(({ id, title }): Option => ({ key: `chat ${id}`, tag: { type: 'chat', id }, name: tidyName(title) || t('chat.untitled'), icon: <MessagesSquare aria-hidden="true" />, outside: false }));
  const groups: Group[] = [{ name: 'records', options: data.records.map(record) }, { name: 'datasets', options: datasets }, { name: 'files', options: data.files.map(record) }, { name: 'people', options: data.people.map(record) }, { name: 'chats', options: chats }];
  return { groups: groups.filter(({ options }) => options.length), waits: false };
}

/**
 * The menu behind an @. `caret` belongs to the very text it was read from, so words that come from elsewhere never open it.
 * The keyboard stays in the box: `keys` says whether a key was meant for the menu.
 */
export function useMentions({ id, input, value, tags, scope, chat, insert, onTags }: {
  id: string;
  input: RefObject<HTMLTextAreaElement | null>;
  value: string;
  tags: readonly BoxTag[];
  scope?: ChatScope;
  /** The chat it is written in. */
  chat?: string;
  /** Puts words in the place of others, as if they were typed. */
  insert: (from: number, to: number, words: string) => void;
  onTags: (tags: BoxTag[]) => void;
}) {
  const { t } = useI18n();
  const [caret, setCaret] = useState<{ value: string; at: number }>();
  /** Where the @ stands whose menu was put away. */
  const [away, setAway] = useState<number>();
  const [chosen, setChosen] = useState<string>();
  const found = caret && caret.value === value ? mentionAt(value, caret.at, tags) : undefined;
  const writing = found && found.start !== away ? found : undefined;
  const { groups, waits } = useFound(writing?.query, scope, chat);
  const options = groups.flatMap(({ options }) => options);
  const marked = options.find(({ key }) => key === chosen) ?? options[0];
  const pick = ({ name, tag, dataset }: Option) => {
    if (!writing || !caret) return;
    const label = labelFor(name, tag, tags);
    setChosen(undefined);
    insert(writing.start, caret.at, `@${label}${/^\s/.test(value.slice(caret.at)) ? '' : ' '}`);
    onTags([...tags.filter((other) => !(other.label === label && other.id === tag.id)), { ...tag, label, ...(dataset ? { dataset } : {}) }]);
    input.current?.focus();
  };
  const optionId = (option: Option | undefined) => option && `${id}-${options.indexOf(option)}`;
  return {
    open: options.length > 0,
    marked: optionId(marked),
    /** After every change and every move of the caret. */
    follow(field: HTMLTextAreaElement) {
      const { value, selectionStart, selectionEnd } = field;
      setCaret(selectionStart === selectionEnd ? { value, at: selectionEnd } : undefined);
      if (away !== undefined && value[away] !== '@') setAway(undefined);
    },
    leave: () => setCaret(undefined),
    keys(event: KeyboardEvent): boolean {
      // A name that is still looked up is not sent as plain words.
      if (waits && event.key === 'Enter') return true;
      if (!options.length || !marked) return false;
      const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
      if (step) setChosen(options[(options.indexOf(marked) + step + options.length) % options.length]!.key);
      else if (event.key === 'Escape') setAway(writing!.start);
      else if (event.key === 'Enter' || event.key === 'Tab') { if (!event.repeat) pick(marked); }
      else return false;
      return true;
    },
    menu: <>
      {options.length > 0 && <div id={id} role="listbox" aria-label={t('mention.list')} className="chat-commands chat-mentions" data-slot="chat-mentions">
        {groups.map((group) => (
          <div key={group.name} role="group" aria-labelledby={`${id}-${group.name}`}>
            <p id={`${id}-${group.name}`}>{t(`mention.${group.name}`)}</p>
            {group.options.map((option) => (
              <div key={option.key} id={optionId(option)} role="option" aria-selected={option === marked} className={cn(option === marked && 'bg-accent text-accent-foreground')}
                ref={option === marked ? (row) => { row?.scrollIntoView?.({ block: 'nearest' }); } : undefined}
                // The box keeps the keyboard.
                onPointerDown={(event) => event.preventDefault()} onClick={() => pick(option)}>
                {option.icon}
                <span className="chat-mentions-name">{option.name}</span>
                {(option.at || option.outside) && <small>{[option.at, option.outside && t('mention.outside')].filter(Boolean).join(' · ')}</small>}
              </div>
            ))}
          </div>
        ))}
      </div>}
      <p role="status" className="sr-only">{writing && options.length > 0 ? t(options.length === 1 ? 'mention.one' : 'mention.found', { n: options.length }) : ''}</p>
    </>,
  };
}
