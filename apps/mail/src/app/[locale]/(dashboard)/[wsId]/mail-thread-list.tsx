'use client';

import { Paperclip, Star } from '@tuturuuu/icons';
import type { MailThreadSummary } from '@tuturuuu/internal-api';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import { cn } from '@tuturuuu/utils/format';
import { useLocale, useTranslations } from 'next-intl';
import { type ReactNode, useEffect, useRef } from 'react';

import { isMailDeliveryFailure } from '@/lib/mail/failed-recipients';
import { MailBlacklistControl } from './mail-blacklist-control';
import type { MailFolder } from './mail-folders';
import { MailLabelBadges } from './mail-label-badges';
import { MailParticipantAvatar } from './mail-participant-avatar';
import { MailPersonName } from './mail-person-name';
import { mailSnippetText } from './mail-snippet-text';
import { MAIL_PREFETCH_LIMITS } from './mail-thread-prefetch';
import {
  formatMailThreadDate,
  formatMailThreadDateTitle,
} from './mail-thread-date';
import { visibleMailLabels } from './mail-visible-labels';

export function MailThreadRow({
  active,
  footer,
  workspaceId,
  folder,
  onClick,
  onPrefetch,
  onSelect,
  selected,
  thread,
}: {
  active: boolean;
  /** Extra row content below the labels, such as the Blocked marker. */
  footer?: ReactNode;
  workspaceId?: string;
  folder?: MailFolder;
  onClick: () => void;
  onPrefetch: () => void;
  onSelect: (selected: boolean) => void;
  selected: boolean;
  thread: MailThreadSummary;
}) {
  const t = useTranslations('mail');
  const locale = useLocale();
  const prefetchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const labels = visibleMailLabels(thread.labels, folder);
  const unread = thread.unreadCount > 0;
  const participant = thread.participants[0];
  const cancelPrefetch = () => {
    if (prefetchTimer.current) clearTimeout(prefetchTimer.current);
    prefetchTimer.current = null;
  };
  const schedulePrefetch = () => {
    cancelPrefetch();
    prefetchTimer.current = setTimeout(
      onPrefetch,
      MAIL_PREFETCH_LIMITS.hoverDelayMs
    );
  };
  useEffect(
    () => () => {
      if (prefetchTimer.current) clearTimeout(prefetchTimer.current);
    },
    []
  );

  return (
    <div
      data-mail-thread-id={thread.id}
      className={cn(
        'group relative min-w-0 max-w-full overflow-hidden rounded-lg transition-colors duration-150 hover:bg-accent/60',
        selected && 'bg-accent/80',
        active && 'bg-accent'
      )}
    >
      <Checkbox
        aria-label={t('select_thread')}
        checked={selected}
        className="absolute top-3.5 left-3 z-10 opacity-100 transition-opacity focus-visible:opacity-100 group-hover:opacity-100 data-[state=checked]:opacity-100 md:opacity-0"
        onCheckedChange={(value) => onSelect(value === true)}
      />
      <button
        data-mail-thread-open={thread.id}
        aria-current={active ? 'true' : undefined}
        className="block w-full min-w-0 max-w-full py-2.5 pr-3 pl-10 text-left focus-visible:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        onClick={onClick}
        onFocus={onPrefetch}
        onPointerEnter={schedulePrefetch}
        onPointerLeave={cancelPrefetch}
        onPointerDown={onPrefetch}
        type="button"
      >
        <div className="flex items-center gap-2">
          <MailParticipantAvatar
            workspaceId={workspaceId}
            address={participant?.address ?? ''}
            name={participant?.displayName}
          />
          {unread ? (
            <>
              <span
                aria-hidden="true"
                className="size-2 shrink-0 rounded-full bg-foreground"
              />
              <span className="sr-only">{t('unread')}</span>
            </>
          ) : null}
          <span
            className={cn(
              'flex min-w-0 flex-1 text-sm',
              unread ? 'font-semibold' : 'text-foreground/80'
            )}
          >
            {participant?.address ? (
              <MailPersonName
                workspaceId={workspaceId}
                address={participant.address}
                name={participant.displayName}
                addressClassName="text-dynamic-blue underline-offset-2 hover:underline"
              />
            ) : (
              <span className="truncate">{t('unknown_sender')}</span>
            )}
            {thread.participants.length > 1 ? (
              <span className="shrink-0">
                {` +${thread.participants.length - 1}`}
              </span>
            ) : null}
          </span>
          {thread.messageCount > 1 ? (
            <span
              title={t('message_count', { count: thread.messageCount })}
              className="shrink-0 text-muted-foreground text-xs tabular-nums"
            >
              <span aria-hidden="true">{thread.messageCount}</span>
              <span className="sr-only">
                {t('message_count', { count: thread.messageCount })}
              </span>
            </span>
          ) : null}
          <time
            className={cn(
              'max-w-[45%] shrink-0 text-right text-xs tabular-nums',
              unread ? 'font-medium text-foreground' : 'text-muted-foreground'
            )}
            dateTime={thread.lastMessageAt ?? undefined}
            title={formatMailThreadDateTitle(thread.lastMessageAt, locale)}
          >
            {formatMailThreadDate(thread.lastMessageAt, locale)}
          </time>
        </div>
        <div className="mt-1 flex items-center gap-2">
          <span
            className={cn(
              'min-w-0 flex-1 truncate text-sm',
              unread ? 'font-semibold' : 'text-foreground/80'
            )}
          >
            {thread.subject || t('no_subject')}
          </span>
          {thread.hasAttachments ? (
            <Paperclip className="size-3.5 shrink-0 text-muted-foreground" />
          ) : null}
          {thread.starred ? <Star className="size-3.5 shrink-0" /> : null}
        </div>
        <p className="mt-0.5 line-clamp-1 break-words text-muted-foreground text-xs leading-5">
          {mailSnippetText(thread.latestSnippet ?? '')}
        </p>
        {thread.deliveryRecipient ? (
          <p className="mt-1 flex min-w-0 items-center gap-1 text-muted-foreground text-xs">
            <span className="shrink-0">{t('to')}:</span>
            <MailPersonName
              workspaceId={workspaceId}
              address={thread.deliveryRecipient}
              name={null}
              className="text-foreground/80"
              addressClassName="text-dynamic-blue underline-offset-2 hover:underline"
            />
          </p>
        ) : null}
      </button>
      {labels.length > 0 ? (
        <div className="flex flex-wrap gap-1 px-3 pb-2 pl-10">
          <MailLabelBadges labels={labels} />
        </div>
      ) : null}
      {workspaceId &&
      thread.latestMessageId &&
      isMailDeliveryFailure(thread.subject, thread.latestSnippet ?? '') ? (
        <div className="px-3 pb-2 pl-10 empty:hidden">
          <MailBlacklistControl
            compact
            key={thread.latestMessageId}
            workspaceId={workspaceId}
            mailboxId={thread.mailboxId}
            messageId={thread.latestMessageId}
          />
        </div>
      ) : null}
      {footer}
    </div>
  );
}
