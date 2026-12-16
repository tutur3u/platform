'use client';

import { Mail, Plus, Users } from '@tuturuuu/icons';
import type { MailMailbox } from '@tuturuuu/internal-api';
import { Button } from '@tuturuuu/ui/button';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { useId } from 'react';
import {
  formatUnreadCount,
  sidebarMailboxes,
} from './mail-shared-mailbox-model';

export type MailSidebarMailboxesState = {
  /** Selected managed mailbox, or `null` while a connected account is open. */
  activeMailboxId: string | null;
  canCreate: boolean;
  loading: boolean;
  mailboxes: MailMailbox[];
};

/** The section appears once there is more than one inbox or one can be made. */
export function showsSidebarMailboxes(state: MailSidebarMailboxesState) {
  return state.loading || state.canCreate || state.mailboxes.length > 1;
}

/**
 * Personal and shared inboxes listed above the folders. The rail variant keeps
 * the same row geometry so icons stay in place when the panel expands.
 */
export function MailSidebarMailboxes({
  collapsed,
  onCreate,
  onSelect,
  state,
}: {
  collapsed: boolean;
  onCreate: () => void;
  onSelect: (mailboxId: string) => void;
  state: MailSidebarMailboxesState;
}) {
  const t = useTranslations('mail');
  const headingId = useId();
  if (!showsSidebarMailboxes(state)) return null;
  const rows = sidebarMailboxes(state.mailboxes);
  const label = (mailbox: MailMailbox) =>
    mailbox.type === 'shared' ? t('shared_mailbox') : t('personal_mailbox');

  if (collapsed) {
    return (
      <div className="pb-2">
        <div aria-hidden className="h-8" />
        <div className="space-y-0.5">
          {state.loading && rows.length === 0 ? <RailSkeleton /> : null}
          {rows.map((mailbox) => {
            const active = mailbox.id === state.activeMailboxId;
            const unread = mailbox.unreadCount ?? 0;
            const Icon = mailbox.type === 'shared' ? Users : Mail;
            const name = `${mailbox.displayName} (${label(mailbox)})`;
            return (
              <Tooltip key={mailbox.id}>
                <TooltipTrigger asChild>
                  <Button
                    aria-current={active ? 'true' : undefined}
                    aria-label={
                      unread > 0
                        ? t('sidebar_mailbox_unread', { name, count: unread })
                        : name
                    }
                    className="relative mx-auto flex h-9 w-10"
                    onClick={() => onSelect(mailbox.id)}
                    size="icon"
                    variant={active ? 'secondary' : 'ghost'}
                  >
                    <Icon className="size-4" />
                    {unread > 0 ? (
                      <span
                        aria-hidden
                        className="absolute top-1.5 right-2 size-2 rounded-full bg-foreground"
                      />
                    ) : null}
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="right">
                  <span className="block font-medium">
                    {mailbox.displayName}
                  </span>
                  <span className="block opacity-80">{mailbox.address}</span>
                </TooltipContent>
              </Tooltip>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <section aria-labelledby={headingId} className="pb-2">
      <div className="flex h-8 items-center gap-2 pr-1 pl-2">
        <h2
          className="min-w-0 flex-1 truncate font-medium text-muted-foreground text-xs"
          id={headingId}
        >
          {t('sidebar_mailboxes')}
        </h2>
        {state.canCreate ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                aria-label={t('shared_mailbox_create.title')}
                className="-my-1 size-7"
                onClick={onCreate}
                size="icon"
                variant="ghost"
              >
                <Plus className="size-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="right">
              {t('shared_mailbox_create.title')}
            </TooltipContent>
          </Tooltip>
        ) : null}
      </div>
      <ul className="space-y-0.5">
        {state.loading && rows.length === 0 ? <PanelSkeleton /> : null}
        {rows.map((mailbox) => {
          const active = mailbox.id === state.activeMailboxId;
          const unread = mailbox.unreadCount ?? 0;
          const Icon = mailbox.type === 'shared' ? Users : Mail;
          return (
            <li key={mailbox.id}>
              <button
                aria-current={active ? 'true' : undefined}
                className={cn(
                  'flex h-9 w-full items-center gap-2.5 rounded-lg pr-3 pl-4 text-left text-sm transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  active && 'bg-accent font-semibold'
                )}
                onClick={() => onSelect(mailbox.id)}
                title={mailbox.address}
                type="button"
              >
                <Icon
                  aria-hidden
                  className={cn(
                    'size-4 shrink-0',
                    !active && 'text-muted-foreground'
                  )}
                />
                <span className="min-w-0 flex-1 truncate">
                  {mailbox.displayName}
                  <span className="sr-only">, {label(mailbox)}</span>
                </span>
                {unread > 0 ? (
                  <span className="shrink-0 rounded-full bg-foreground px-2 py-0.5 font-normal text-background text-xs tabular-nums">
                    {formatUnreadCount(unread)}
                    <span className="sr-only"> {t('unread')}</span>
                  </span>
                ) : null}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function PanelSkeleton() {
  return (
    <>
      {[0, 1].map((row) => (
        <li
          aria-hidden
          className="flex h-9 items-center gap-2.5 pr-3 pl-4"
          key={row}
        >
          <Skeleton className="size-4" />
          <Skeleton className="h-3.5 w-28" />
        </li>
      ))}
    </>
  );
}

function RailSkeleton() {
  return (
    <>
      {[0, 1].map((row) => (
        <div
          aria-hidden
          className="mx-auto flex h-9 w-10 items-center justify-center"
          key={row}
        >
          <Skeleton className="size-4" />
        </div>
      ))}
    </>
  );
}
