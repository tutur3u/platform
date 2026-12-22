import { ProjectSwitcher } from './project-switcher';
import { ArrowLeft, MessageSquare, Plus, Search, X } from '@tuturuuu/icons/lucide';
import { Input } from '@tuturuuu/ui/input';
import { toast } from '@tuturuuu/ui/sonner';
import { useDebouncedValue } from '@tanstack/react-pacer';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import type { ChatThread } from '../../chat/types';
import { chatListQuery, useOpenChat } from '../chat-api';
import { useI18n } from '../i18n';
import { chatReturnTarget } from '../lib/sidebar-layout';
import { IconAction, RailTip, rowColumns, rowGrid, rowInteractive, SidebarAction, SidebarHeader, SidebarModeMenu, slotIcon } from './sidebar-parts';

function groupDate(timestamp: number, language: string, today: Date, yesterday: Date) {
  const day = new Date(timestamp);
  const value = day.toDateString();
  if (value === today.toDateString()) return 'today';
  if (value === yesterday.toDateString()) return 'yesterday';
  return new Intl.DateTimeFormat(language, { dateStyle: 'medium' }).format(day);
}

/** Starts a thread and opens it; shared by the sidebar and the empty Chat page. */
export function useCreateChat() {
  const { errorMessage } = useI18n();
  const open = useOpenChat();
  return useMutation({ mutationFn: () => open(), onError: (error) => toast.error(errorMessage(error)) });
}

/**
 * Chat's sidebar, in place of the app navigation: Back to the page before Chat, new thread,
 * thread search on demand and the threads. `compact` is the collapsed rail.
 */
export function ChatSidebar({
  thread,
  compact = false,
  searchOpen,
  onSearchOpenChange,
  onNavigate,
  onExpandSearch,
}: {
  thread?: string;
  compact?: boolean;
  searchOpen: boolean;
  onSearchOpenChange: (open: boolean) => void;
  onNavigate: () => void;
  /** From the rail: open the full sidebar with search focused. */
  onExpandSearch: () => void;
}) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const create = useCreateChat();
  const row = `${rowGrid} ${rowColumns(compact)} ${rowInteractive}`;
  const back = () => {
    onNavigate();
    void navigate({ href: chatReturnTarget() });
  };
  return (
    <nav data-chat-list="" className="sidebar flex h-full min-h-0 flex-col gap-3 p-3" aria-label={t('chat.threads')}>
      <SidebarHeader
        compact={compact}
        mark={
          <IconAction label={t('chat.back')} side={compact ? 'right' : 'bottom'} onClick={back} className="size-8">
            <ArrowLeft className="size-4" aria-hidden="true" />
          </IconAction>
        }
        title={<h1 className="truncate font-semibold text-lg">{t('chat.title')}</h1>}
      />
      <ProjectSwitcher compact={compact} />
      <div className="shrink-0 space-y-0.5">
        <SidebarAction
          compact={compact}
          data-sidebar-action="thread-search"
          label={t('chat.search')}
          aria-expanded={compact ? undefined : searchOpen}
          onClick={() => (compact ? onExpandSearch() : onSearchOpenChange(!searchOpen))}
        >
          <Search className={slotIcon} aria-hidden="true" />
        </SidebarAction>
        <SidebarAction compact={compact} label={t('chat.new')} disabled={create.isPending} onClick={() => create.mutate()}>
          <Plus className={slotIcon} aria-hidden="true" />
        </SidebarAction>
      </div>
      {!compact && (
        <>
          {searchOpen && <ThreadSearchList thread={thread} onClose={() => onSearchOpenChange(false)} onNavigate={onNavigate} />}
          {!searchOpen && <ThreadList thread={thread} query="" onNavigate={onNavigate} />}
        </>
      )}
      <div className="mt-auto space-y-0.5">
        {compact && (
          <RailTip compact label={t('chat.threads')}>
            <button type="button" className={row} data-sidebar-action="thread-search" aria-label={t('chat.threads')} onClick={onExpandSearch}>
              <MessageSquare className={slotIcon} aria-hidden="true" />
            </button>
          </RailTip>
        )}
        <SidebarModeMenu compact={compact} />
      </div>
    </nav>
  );
}

function ThreadSearchList({ thread, onClose, onNavigate }: { thread?: string; onClose: () => void; onNavigate: () => void }) {
  const { t } = useI18n();
  const [search, setSearch] = useState('');
  const [query] = useDebouncedValue(search, { wait: 200 });
  return (
    <>
      <div className="relative px-2">
        <Input
          autoFocus
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Escape') return;
            event.stopPropagation();
            if (search) setSearch('');
            else onClose();
          }}
          placeholder={t('chat.search')}
          aria-label={t('chat.search')}
          className="h-8 pr-8"
        />
        <button
          type="button"
          className="-translate-y-1/2 absolute top-1/2 right-3 rounded p-0.5 text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={t('chat.closeSearch')}
          onClick={onClose}
        >
          <X className="size-3.5" aria-hidden="true" />
        </button>
      </div>
      <ThreadList thread={thread} query={query} onNavigate={onNavigate} />
    </>
  );
}

function ThreadList({ thread, query, onNavigate }: { thread?: string; query: string; onNavigate: () => void }) {
  const { t, language, errorMessage } = useI18n();
  const chats = useQuery(chatListQuery(query));
  const today = new Date();
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  const groups = new Map<string, ChatThread[]>();
  for (const item of chats.data ?? []) {
    const key = item.pinned ? 'pinned' : groupDate(item.updatedAt, language, today, yesterday);
    const list = groups.get(key);
    if (list) list.push(item);
    else groups.set(key, [item]);
  }
  return (
    <div className="min-h-0 flex-1 space-y-3 overflow-y-auto">
      {chats.error && <p className="px-2 text-destructive text-sm" role="alert">{errorMessage(chats.error)}</p>}
      {chats.data?.length === 0 && <p className="px-2 text-muted-foreground text-sm">{t(query ? 'chat.noThreads' : 'chat.noThreadsYet')}</p>}
      {[...groups].map(([name, items]) => (
        <section key={name}>
          <h2 className="grid grid-cols-[2rem_minmax(0,1fr)] gap-2 px-2 pb-1 font-semibold text-muted-foreground text-xs">
            <span aria-hidden="true" />
            {name === 'pinned' || name === 'today' || name === 'yesterday' ? t(`chat.${name}`) : name}
          </h2>
          <ul className="space-y-0.5">
            {items.map((item) => {
              const label = item.title || t('chat.untitled');
              const current = item.id === thread;
              return (
                <li key={item.id}>
                  <Link
                    to="/chat"
                    search={{ thread: item.id }}
                    className={`${rowGrid} ${rowColumns(false)} ${rowInteractive} ${current ? 'bg-accent font-semibold text-accent-foreground' : ''}`}
                    aria-current={current ? 'page' : undefined}
                    title={label}
                    onClick={onNavigate}
                  >
                    <MessageSquare className="size-3.5 justify-self-center text-muted-foreground" aria-hidden="true" />
                    <span className="truncate">{label}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
