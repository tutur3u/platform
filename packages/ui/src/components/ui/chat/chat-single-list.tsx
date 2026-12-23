'use client';

import { useVirtualizer } from '@tanstack/react-virtual';
import { LoaderCircle, Pin, RotateCw } from '@tuturuuu/icons';
import type { ChatConversation } from '@tuturuuu/internal-api';
import { cn } from '@tuturuuu/utils/format';
import { useLocale, useTranslations } from 'next-intl';
import { type CSSProperties, type UIEvent, useRef } from 'react';
import { Avatar, AvatarFallback, AvatarImage } from '../avatar';
import { Button } from '../button';
import { Tooltip, TooltipContent, TooltipTrigger } from '../tooltip';
import {
  formatChatListTime,
  getChatAvatarTone,
  getChatConversationTime,
  getChatListPreview,
} from './chat-single-list-utils';
import {
  getChatInitials,
  getConversationTitle,
  isChatConversationPinned,
  isUnreadChat,
} from './utils';

const ROW_HEIGHT = 56;
/** Near the end of the list, so the next page is there in time. */
const LOAD_MORE_DISTANCE = 280;

export interface ChatListFailureLabels {
  loadFailed: string;
  tryAgain: string;
}

export interface ChatSingleListLabels extends ChatListFailureLabels {
  loadMore: string;
  /** Nothing matches so far, but there are older conversations. */
  noneRecent: string;
}

export interface ChatSingleListProps {
  /** The icon rail: only the pictures, with their names on hover. */
  compact?: boolean;
  conversations: ChatConversation[];
  currentUserId: string;
  hasMore?: boolean;
  isLoadingMore?: boolean;
  labels: ChatSingleListLabels;
  loadFailed?: boolean;
  onLoadMore: () => void;
  onSelect: (conversationId: string) => void;
  selectedConversationId?: string | null;
}

/** Says that the conversations did not load, and offers to try again. */
function ChatListFailure({
  compact = false,
  labels,
  onRetry,
}: {
  compact?: boolean;
  labels: ChatListFailureLabels;
  onRetry: () => void;
}) {
  const retry = (
    <Button
      aria-label={
        compact ? `${labels.loadFailed} ${labels.tryAgain}` : undefined
      }
      onClick={onRetry}
      size={compact ? 'icon' : 'sm'}
      type="button"
      variant="outline"
    >
      {compact ? <RotateCw /> : labels.tryAgain}
    </Button>
  );

  return (
    <div className="flex flex-col items-center gap-2 py-3" role="alert">
      {compact ? (
        <Tooltip>
          <TooltipTrigger asChild>{retry}</TooltipTrigger>
          <TooltipContent side="right">{labels.loadFailed}</TooltipContent>
        </Tooltip>
      ) : (
        <>
          <p className="text-center text-muted-foreground text-xs">
            {labels.loadFailed}
          </p>
          {retry}
        </>
      )}
    </div>
  );
}

/** The same in the page, for small windows, where the list is closed. */
export function ChatPageFailure({
  labels,
  query,
}: {
  labels?: ChatListFailureLabels;
  query: { isError: boolean; isFetching: boolean; refetch: () => unknown };
}) {
  if (!labels || !query.isError || query.isFetching) return null;
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center p-8 md:hidden">
      <ChatListFailure labels={labels} onRetry={() => void query.refetch()} />
    </div>
  );
}

/** Every conversation in one list, as the desktop app shows them. */
export function ChatSingleList({
  compact = false,
  conversations,
  currentUserId,
  hasMore = false,
  isLoadingMore = false,
  labels,
  loadFailed = false,
  onLoadMore,
  onSelect,
  selectedConversationId,
}: ChatSingleListProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const virtualizer = useVirtualizer({
    count: conversations.length,
    estimateSize: () => ROW_HEIGHT,
    getItemKey: (index) => conversations[index]?.id ?? index,
    getScrollElement: () => scrollRef.current,
    overscan: 8,
  });

  function maybeLoadMore(event: UIEvent<HTMLDivElement>) {
    if (!hasMore || isLoadingMore || loadFailed) return;
    const { clientHeight, scrollHeight, scrollTop } = event.currentTarget;
    if (scrollHeight - scrollTop - clientHeight < LOAD_MORE_DISTANCE)
      onLoadMore();
  }

  return (
    <div
      className={cn(
        'h-full overflow-y-auto overflow-x-hidden overscroll-contain p-2',
        compact && 'scrollbar-none'
      )}
      onScroll={maybeLoadMore}
      ref={scrollRef}
    >
      <ul
        className="relative h-(--list-height)"
        style={
          {
            '--list-height': `${virtualizer.getTotalSize()}px`,
          } as CSSProperties
        }
      >
        {virtualizer.getVirtualItems().map((item) => {
          const conversation = conversations[item.index];
          if (!conversation) return null;
          return (
            <li
              aria-posinset={item.index + 1}
              aria-setsize={hasMore ? -1 : conversations.length}
              className="absolute inset-x-0 top-0 h-(--row-height) translate-y-(--row-start)"
              key={item.key}
              style={
                {
                  '--row-height': `${item.size}px`,
                  '--row-start': `${item.start}px`,
                } as CSSProperties
              }
            >
              <ChatSingleListRow
                compact={compact}
                conversation={conversation}
                currentUserId={currentUserId}
                isSelected={conversation.id === selectedConversationId}
                onSelect={onSelect}
              />
            </li>
          );
        })}
      </ul>
      {loadFailed ? (
        <ChatListFailure
          compact={compact}
          labels={labels}
          onRetry={onLoadMore}
        />
      ) : hasMore && !compact ? (
        <div className="flex flex-col items-center gap-2 py-3">
          {conversations.length === 0 && !isLoadingMore ? (
            <p className="text-center text-muted-foreground text-xs">
              {labels.noneRecent}
            </p>
          ) : null}
          <Button
            aria-busy={isLoadingMore}
            onClick={() => {
              if (!isLoadingMore) onLoadMore();
            }}
            size="sm"
            type="button"
            variant="ghost"
          >
            {isLoadingMore ? <LoaderCircle className="animate-spin" /> : null}
            {labels.loadMore}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function ChatSingleListRow({
  compact,
  conversation,
  currentUserId,
  isSelected,
  onSelect,
}: {
  compact: boolean;
  conversation: ChatConversation;
  currentUserId: string;
  isSelected: boolean;
  onSelect: (conversationId: string) => void;
}) {
  const t = useTranslations('chat');
  const locale = useLocale();
  const title = getConversationTitle(conversation, currentUserId, {
    ai: t('assistant_name'),
    channel: t('untitled_channel'),
    chat: t('untitled_chat'),
    direct: t('direct_message'),
    external: t('external_sender'),
    group: t('group_chat'),
  });
  const otherPerson =
    conversation.type === 'direct'
      ? conversation.members.find((member) => member.userId !== currentUserId)
          ?.user
      : null;
  const unread = isUnreadChat(conversation, currentUserId);
  const unreadLabel = unread
    ? t('unread_messages_count', { count: conversation.unreadCount })
    : null;
  const time = getChatConversationTime(conversation);
  const dot = (
    <span
      aria-hidden="true"
      className={cn(
        'size-2 shrink-0 rounded-full bg-dynamic-blue',
        compact && 'absolute top-1.5 right-1 ring-2 ring-background'
      )}
    />
  );

  const row = (
    <button
      aria-current={isSelected ? 'true' : undefined}
      aria-label={
        compact ? [title, unreadLabel].filter(Boolean).join(', ') : undefined
      }
      className={cn(
        'relative flex h-full w-full min-w-0 items-center gap-2.5 rounded-md px-2 text-left outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
        compact && 'justify-center px-0',
        isSelected && 'bg-accent text-accent-foreground'
      )}
      onClick={() => onSelect(conversation.id)}
      type="button"
    >
      <Avatar aria-hidden="true">
        <AvatarImage alt="" src={otherPerson?.avatarUrl ?? undefined} />
        <AvatarFallback>
          <span
            className={cn(
              'flex size-full items-center justify-center font-semibold text-xs',
              getChatAvatarTone(conversation.id)
            )}
          >
            {getChatInitials(title)}
          </span>
        </AvatarFallback>
      </Avatar>
      {compact ? null : (
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-1.5">
            <span
              className={cn(
                'min-w-0 flex-1 truncate text-sm leading-5',
                unread ? 'font-semibold' : 'font-medium'
              )}
              title={title}
            >
              {title}
            </span>
            {isChatConversationPinned(conversation, currentUserId) ? (
              <Pin
                aria-hidden="true"
                className="size-3 shrink-0 text-muted-foreground"
              />
            ) : null}
            <time
              className="shrink-0 text-xs text-muted-foreground"
              dateTime={time}
            >
              {formatChatListTime(time, locale)}
            </time>
          </span>
          <span className="block truncate text-muted-foreground text-xs leading-4">
            {getChatListPreview(conversation, {
              attachment: t('attachment'),
              messageDeleted: t('message_deleted'),
              noMessagesYet: t('no_messages_yet'),
              systemEvent: t('system_event'),
            })}
          </span>
        </span>
      )}
      {unread ? dot : null}
      {unread && !compact ? (
        <span className="sr-only">{unreadLabel}</span>
      ) : null}
    </button>
  );

  if (!compact) return row;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{row}</TooltipTrigger>
      <TooltipContent side="right">{title}</TooltipContent>
    </Tooltip>
  );
}
