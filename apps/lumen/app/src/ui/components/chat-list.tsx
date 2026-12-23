import { showDate } from '../lib/dates';
import { ProjectSwitcher, RailProject } from './project-switcher';
import { JobSign } from './model-job';
import { ArrowLeft, MessageSquare, Plus, Search, Settings, TextSearch, X } from '@tuturuuu/icons/lucide';
import { Input } from '@tuturuuu/ui/input';
import { toast } from '@tuturuuu/ui/sonner';
import { useDebouncedValue } from '@tanstack/react-pacer';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import type { ChatThread } from '../../chat/types';
import { chatListQuery, useOpenChat } from '../chat-api';
import { useI18n } from '../i18n';
import { chatLink } from '../lib/chat-kept';
import { chatReturnTarget } from '../lib/sidebar-layout';
import { TypingDots } from './conversation-pending';
import { useAnswering } from './conversation-session';
import { IconAction, isMac, RailTip, rowColumns, rowGrid, rowInteractive, SidebarAction, SidebarHeader, slotIcon } from './sidebar-parts';

function groupDate(timestamp: number, language: string, today: Date, yesterday: Date) {
  const day = new Date(timestamp);
  const value = day.toDateString();
  if (value === today.toDateString()) return 'today';
  if (value === yesterday.toDateString()) return 'yesterday';
  return showDate(timestamp, language);
}

/** Starts a thread and opens it; shared by the sidebar and the empty Chat page. */
export function useCreateChat() {
  const { errorMessage } = useI18n();
  const open = useOpenChat();
  return useMutation({ mutationFn: () => open(), onError: (error) => toast.error(errorMessage(error)) });
}

/**
 * Chat's sidebar, in place of the app navigation: Back to the page before Chat, Search, new thread,
 * thread search on demand, the threads and Settings. `compact` is the collapsed rail.
 */
export function ChatSidebar({
  thread,
  compact = false,
  searchOpen,
  onSearchOpenChange,
  onNavigate,
  onExpandSearch,
  onSettings,
  onOpenPalette,
}: {
  thread?: string;
  compact?: boolean;
  searchOpen: boolean;
  onSearchOpenChange: (open: boolean) => void;
  onNavigate: () => void;
  /** From the rail: open the full sidebar with search focused. */
  onExpandSearch: () => void;
  onSettings: () => void;
  onOpenPalette: () => void;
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
        actions={<ProjectSwitcher onNavigate={onNavigate} />}
      />
      <div className="shrink-0 space-y-0.5">
        <SidebarAction compact={compact} label={t('sidebar.search')} aria-label={t('palette.open')} shortcut={isMac() ? '⌘K' : 'Ctrl K'} aria-keyshortcuts="Meta+K Control+K" onClick={onOpenPalette}>
          <Search className={slotIcon} aria-hidden="true" />
        </SidebarAction>
        <SidebarAction
          compact={compact}
          data-sidebar-action="thread-search"
          label={t('chat.search')}
          aria-expanded={compact ? undefined : searchOpen}
          onClick={() => (compact ? onExpandSearch() : onSearchOpenChange(!searchOpen))}
        >
          <TextSearch className={slotIcon} aria-hidden="true" />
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
        <JobSign compact={compact} onOpen={onNavigate} />
        <RailProject compact={compact} onNavigate={onNavigate} />
        <SidebarAction compact={compact} label={t('nav.settings')} aria-haspopup="dialog" onClick={onSettings}>
          <Settings className={slotIcon} aria-hidden="true" />
        </SidebarAction>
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
          placeholder={t('app.find')}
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
  const answering = useAnswering();
  // A new chat is stored with its first reply. Until then it is listed while that reply is written.
  const drafts = query ? [] : answering.filter((item) => item.draft && !chats.data?.some((chat) => chat.id === item.id));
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
      {chats.data?.length === 0 && !drafts.length && <p className="px-2 text-muted-foreground text-sm">{t(query ? 'chat.noThreads' : 'chat.noThreadsYet')}</p>}
      {drafts.length > 0 && (
        <ul className="space-y-0.5">
          {drafts.map(({ id, question }) => <ThreadRow key={id} link={chatLink(id, true)} label={question} current={thread === chatLink(id, true)} answering onNavigate={onNavigate} />)}
        </ul>
      )}
      {[...groups].map(([name, items]) => (
        <section key={name}>
          <h2 className="grid grid-cols-[2rem_minmax(0,1fr)] gap-2 px-2 pb-1 font-semibold text-muted-foreground text-xs">
            <span aria-hidden="true" />
            {name === 'pinned' || name === 'today' || name === 'yesterday' ? t(`chat.${name}`) : name}
          </h2>
          <ul className="space-y-0.5">
            {items.map((item) => (
              <ThreadRow key={item.id} link={item.id} label={item.title || t('chat.untitled')} current={item.id === thread}
                answering={answering.some((entry) => entry.id === item.id)} onNavigate={onNavigate} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function ThreadRow({ link, label, current, answering, onNavigate }: { link: string; label: string; current: boolean; answering: boolean; onNavigate: () => void }) {
  const { t } = useI18n();
  return (
    <li>
      <Link
        to="/chat"
        search={{ thread: link }}
        className={`${rowGrid} ${rowColumns(false)} ${rowInteractive} ${current ? 'bg-accent font-semibold text-accent-foreground' : ''}`}
        aria-current={current ? 'page' : undefined}
        title={label}
        onClick={onNavigate}
      >
        {answering ? <span className="chat-row-typing"><TypingDots /></span>
          : <MessageSquare className="size-3.5 justify-self-center text-muted-foreground" aria-hidden="true" />}
        <span className="truncate">{label}{answering && <span className="sr-only"> · {t('conversation.writing')}</span>}</span>
      </Link>
    </li>
  );
}
