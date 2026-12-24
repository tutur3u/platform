import { ProjectSwitcher, RailProject } from './project-switcher';
import { Archive, ArchiveRestore, ArrowLeft, ChevronRight, MessageSquare, MessageSquarePlus, Search, TextSearch, X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { toast } from '@tuturuuu/ui/sonner';
import { useDebouncedValue } from '@tanstack/react-pacer';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { type KeyboardEvent, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { ChatThread } from '../../chat/types';
import { askForChat, CHAT_KEYS, isRenameKey } from '../chat-actions';
import { chatListQuery, useOpenChat } from '../chat-api';
import { hasPointer } from '../chat-keyboard';
import { useI18n } from '../i18n';
import { chatGroups } from '../lib/chat-groups';
import { chatLink } from '../lib/chat-kept';
import { settlesGroups, softens } from '../lib/list-motion';
import { newChatKeys } from '../lib/new-chat';
import { chatReturnTarget } from '../lib/sidebar-layout';
import './chat-row.css';
import { ChatMenu } from './chat-thread-actions';
import { ChatTitleField } from './chat-title';
import { TypingDots } from './conversation-pending';
import { useAnswering, useUnread } from './conversation-session';
import { NewAction } from './new-menu';
import { shortcutText } from './shortcuts-section';
import { SidebarFoot } from './sidebar-foot';
import { IconAction, isMac, RailTip, rowColumns, rowGrid, rowInteractive, SidebarAction, SidebarHeader, slotIcon } from './sidebar-parts';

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
        <NewAction compact={compact} onNavigate={onNavigate} />
        <SidebarAction
          compact={compact}
          data-sidebar-action="thread-search"
          label={t('chat.search')}
          aria-expanded={compact ? undefined : searchOpen}
          onClick={() => (compact ? onExpandSearch() : onSearchOpenChange(!searchOpen))}
        >
          <TextSearch className={slotIcon} aria-hidden="true" />
        </SidebarAction>
        <SidebarAction compact={compact} label={t('chat.new')} shortcut={shortcutText(newChatKeys().keys)} aria-keyshortcuts={newChatKeys().aria} disabled={create.isPending} onClick={() => create.mutate()}>
          <MessageSquarePlus className={slotIcon} aria-hidden="true" />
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
        <RailProject compact={compact} onNavigate={onNavigate} />
        <SidebarFoot compact={compact} onSettings={onSettings} onNavigate={onNavigate} />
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
          className="-translate-y-1/2 absolute top-1/2 right-3 rounded p-0.5 text-muted-foreground hover:text-foreground"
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

/** With `onPick` a chat opens where the list stands, instead of on the Chat page. */
export function ThreadList({ thread, query, onNavigate, onPick }: { thread?: string; query: string; onNavigate: () => void; onPick?: (id: string) => void }) {
  const { t, language, errorMessage } = useI18n();
  const chats = useQuery(chatListQuery(query));
  const answering = useAnswering();
  const unread = useUnread();
  const [archive, setArchive] = useState(false);
  const archived = chats.data?.filter((chat) => chat.archived) ?? [];
  // The last one that goes back closes the view, so the next one that is archived does not open it.
  if (archive && !query && chats.data && !chats.isPlaceholderData && !archived.length) setArchive(false);
  // A search looks in all of them.
  const away = archive && !query && archived.length > 0;
  const shown = query ? chats.data : away ? archived.map((chat) => ({ ...chat, pinned: false })) : chats.data?.filter((chat) => !chat.archived);
  // A new chat is stored with its first reply. Until then it is listed while that reply is written.
  const drafts = query || away ? [] : answering.filter((item) => item.draft && !chats.data?.some((chat) => chat.id === item.id));
  // An answer can bring a chat to the top at any time. Not while a menu is open: it would go along, from under the pointer.
  const [menu, setMenu] = useState<string>();
  // One menu can still be closing while the next one is open already.
  const onMenu = (id: string, open: boolean) => setMenu((now) => open ? id : now === id ? undefined : now);
  const latest = { drafts, groups: chatGroups(shown ?? [], language) };
  const listed = useRef(latest);
  if (!menu) listed.current = latest;
  const none = !listed.current.drafts.length && listed.current.groups.every(({ items }) => !items.length);
  const known = new Map(chats.data?.map((chat) => [chat.id, chat]));
  return (
    <div ref={settlesGroups} className="min-h-0 flex-1 space-y-3 overflow-y-auto [overflow-anchor:none]">
      {chats.error && <p className="px-2 text-destructive text-sm" role="alert">{errorMessage(chats.error)}</p>}
      {away && <button type="button" data-place="archive-back" className={`${rowGrid} ${rowColumns(false)} ${rowInteractive} font-semibold`} onClick={() => setArchive(false)}>
        <ArrowLeft className={slotIcon} aria-hidden="true" /><span className="truncate">{t('chat.archivedList')}</span><span className="sr-only">{t('chat.archivedBack')}</span>
      </button>}
      {shown && none && <p className="px-2 text-muted-foreground text-sm">{t(query ? 'chat.noThreads' : archived.length ? 'chat.allArchived' : 'chat.noThreadsYet')}</p>}
      {listed.current.groups.map(({ name, items }) => {
        const starting = name === 'today' ? listed.current.drafts : [];
        return (items.length > 0 || starting.length > 0) && (
          <section key={name}>
            <h2 data-place={`group-${name}`} className="grid grid-cols-[2rem_minmax(0,1fr)] gap-2 px-2 pb-1 font-semibold text-muted-foreground text-xs">
              <span aria-hidden="true" />
              {name === 'pinned' || name === 'today' || name === 'yesterday' ? t(`chat.${name}`) : name}
            </h2>
            <ul className="space-y-0.5">
              {starting.map(({ id, question }) => <ThreadRow key={id} place={id} link={chatLink(id, true)} label={question} current={thread === (onPick ? id : chatLink(id, true))} answering onNavigate={onNavigate} onPick={onPick && (() => onPick(id))} />)}
              {items.map((entry) => known.get(entry.id) ?? entry).map((item) => (
                <ThreadRow key={item.id} place={item.id} onMenu={(open) => onMenu(item.id, open)} chat={item} mark={Boolean(query && item.archived)} link={item.id} label={item.title || t('chat.untitled')} current={item.id === thread}
                  answering={answering.some((entry) => entry.id === item.id)} unread={unread.has(item.id)} onNavigate={onNavigate} onPick={onPick && (() => onPick(item.id))} />
              ))}
            </ul>
          </section>
        );
      })}
      {!query && !away && archived.length > 0 && <button type="button" data-place="archive" className={`${rowGrid} grid-cols-[2rem_minmax(0,1fr)_auto] ${rowInteractive}`} onClick={() => setArchive(true)}>
        {/* The dot in the side bar leads here, so it goes on to the chat. */}
        {archived.some(({ id }) => unread.has(id)) ? unreadDot : <Archive className="size-3.5 justify-self-center text-muted-foreground" aria-hidden="true" />}
        <span className="truncate">{t('chat.archivedList')}{archived.some(({ id }) => unread.has(id)) && <span className="sr-only"> · {t('conversation.newAnswer')}</span>}</span>
        <span className="flex items-center gap-1 text-muted-foreground text-xs tabular-nums">{archived.length}<ChevronRight className="size-3.5" aria-hidden="true" /></span>
      </button>}
    </div>
  );
}

/** An answer that nobody has read yet. */
const unreadDot = <span className="size-2 justify-self-center rounded-full bg-info" aria-hidden="true" />;

function ThreadRow({ place, onMenu, chat, mark = false, link, label, current, answering, unread = false, onNavigate, onPick }: {
  /** What it is called wherever it stands: see lib/list-motion.ts. */
  place: string;
  /** Its menu opens, or is gone. */
  onMenu?: (open: boolean) => void;
  /** Absent until its first reply is stored. */
  chat?: ChatThread;
  /** Says that it is archived, where it stands among others. */
  mark?: boolean;
  link: string; label: string; current: boolean; answering: boolean; unread?: boolean; onNavigate: () => void; onPick?: () => void;
}) {
  const { t } = useI18n();
  const row = useRef<HTMLLIElement>(null);
  // Most rows are never pointed at, so a long list goes without their menus. A finger cannot rest on a row.
  const [near, setNear] = useState(() => !hasPointer());
  const [menu, setMenu] = useState(false);
  const [naming, setNaming] = useState(false);
  const icon = answering ? <span className="chat-row-typing"><TypingDots /></span>
    : unread ? unreadDot
    : <MessageSquare className="size-3.5 justify-self-center text-muted-foreground" aria-hidden="true" />;
  const columns = `${rowGrid} ${rowColumns(false)}`;
  if (chat && naming) return (
    <li ref={row} data-place={place} className={columns}>
      {icon}
      <ChatTitleField chat={chat} className="-ml-1.5 h-7 min-w-0 px-1.5 md:text-sm" onDone={(keys) => {
        flushSync(() => setNaming(false));
        if (keys) row.current?.querySelector<HTMLElement>('a, button')?.focus();
      }} />
    </li>
  );
  const opener = {
    className: `${columns} ${rowInteractive} ${current ? 'bg-accent font-semibold text-accent-foreground' : ''}`,
    title: label,
    ...(chat && {
      'aria-keyshortcuts': CHAT_KEYS.rename,
      onDoubleClick: () => setNaming(true),
      onKeyDown: (event: KeyboardEvent) => {
        if (!isRenameKey(event)) return;
        event.preventDefault();
        event.stopPropagation();
        setNaming(true);
      },
    }),
  };
  const words = <>
    {icon}
    <span className="flex min-w-0 items-baseline gap-2">
      {/* The words for a screen reader stand after the whole name, so they are cut off with it instead of making the list wider. */}
      <span className="relative truncate"><span ref={softens}>{label}</span>{(answering || unread) && <span className="sr-only"> · {t(answering ? 'conversation.writing' : 'conversation.newAnswer')}</span>}</span>
      {mark && <span className="shrink-0 font-normal text-muted-foreground text-xs">{t('chat.archivedMark')}</span>}
    </span>
  </>;
  return (
    <li ref={row} data-place={place} className="chat-row" data-archived={chat?.archived || undefined} onPointerEnter={() => setNear(true)} onFocus={() => setNear(true)} onContextMenu={(event) => {
      if (!chat || !event.currentTarget.contains(event.target as Node)) return;
      event.preventDefault();
      setNear(true);
      setMenu(true);
      onMenu?.(true);
    }}>
      {onPick ? <button type="button" {...opener} aria-current={current || undefined} onClick={() => { onPick(); onNavigate(); }}>{words}</button>
        : <Link to="/chat" search={{ thread: link }} {...opener} aria-current={current ? 'page' : undefined} onClick={onNavigate}>{words}</Link>}
      {chat?.archived && near && <Button type="button" size="icon" variant="ghost" className="chat-row-menu chat-row-back" aria-label={`${t('chat.unarchive')}: ${label}`} title={t('chat.unarchive')} onClick={() => askForChat({ kind: 'archive', chat })}><ArchiveRestore aria-hidden="true" /></Button>}
      {chat && near && <ChatMenu chat={chat} name={label} busy={answering} open={menu} onOpenChange={(open) => { setMenu(open); if (open) onMenu?.(true); }} onClosed={() => onMenu?.(false)} className="chat-row-menu" onRename={() => flushSync(() => setNaming(true))} />}
    </li>
  );
}
