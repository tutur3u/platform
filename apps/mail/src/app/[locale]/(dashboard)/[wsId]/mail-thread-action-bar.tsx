'use client';

import {
  Archive,
  ArchiveRestore,
  Clock,
  Forward,
  List,
  Mail,
  MailOpen,
  Pencil,
  Reply,
  ReplyAll,
  Star,
  Tag,
  Trash2,
} from '@tuturuuu/icons';
import { DropdownMenuItem } from '@tuturuuu/ui/dropdown-menu';
import { FloatingBar } from '@tuturuuu/ui/floating-bar';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { type ReactNode, useState } from 'react';
import { MailBarButton } from './mail-bar-button';
import { MailIconButton } from './mail-icon-button';
import { useMailKeyboardPreference } from './mail-keyboard-preference';
import { MailLabelMenu } from './mail-label-menu';
import {
  type MailThreadBarCommand,
  mailThreadBarPlan,
} from './mail-thread-bar-plan';
import { MailThreadMoreMenu } from './mail-thread-more-menu';
import { MailThreadPreferenceMenu } from './mail-thread-preference-menu';
import { useMailBarSize } from './use-mail-bar-size';

const SHORTCUTS: Partial<Record<MailThreadBarCommand | 'archive', string>> = {
  archive: 'E',
  forward: 'F',
  reply: 'R',
  reply_all: 'A',
  star: 'S',
  trash: '#',
};

/** Commands that open the composer, so a pending change does not block them. */
const COMPOSES = new Set<MailThreadBarCommand>([
  'forward',
  'reply',
  'reply_all',
]);

/**
 * The open conversation's one action area: a floating bar with Archive (or
 * Restore, or Edit draft) filled, the commands that fit beside it, and More
 * for the rest.
 */
export function MailThreadActionBar({
  actionPending,
  canRestore = false,
  canTrash = true,
  hasHtml,
  isDraft,
  onArchive,
  onBack,
  onEditDraft,
  onForward,
  onRead,
  onReply,
  onReplyAll,
  onRestore,
  onStar,
  onTrash,
  organize,
  spamAction,
  starred,
  unread,
}: {
  actionPending: boolean;
  /** The conversation is archived or in Trash. */
  canRestore?: boolean;
  canTrash?: boolean;
  hasHtml: boolean;
  isDraft: boolean;
  onArchive: () => void;
  onBack: () => void;
  onEditDraft?: () => void;
  onForward?: () => void;
  onRead?: () => void;
  onReply?: () => void;
  onReplyAll?: () => void;
  onRestore?: () => void;
  onStar: () => void;
  onTrash: () => void;
  /** Enables labels and snooze for the conversation. */
  organize?: {
    mailboxId: string;
    onChanged: () => Promise<unknown>;
    threadId: string;
    workspaceId: string;
  };
  /** Stays mounted at every width, so it can own a keyboard shortcut. */
  spamAction?: ReactNode;
  starred: boolean;
  unread: boolean;
}) {
  const t = useTranslations('mail');
  const [shortcutsEnabled] = useMailKeyboardPreference();
  const [openMenu, setOpenMenu] = useState<'labels' | 'preferences' | null>(
    null
  );
  const { row, size } = useMailBarSize();

  const commands: Record<
    Exclude<MailThreadBarCommand, 'labels' | 'preferences'>,
    { icon: ReactNode; label: string; run?: () => void }
  > = {
    forward: {
      icon: <Forward className="size-4 rtl:-scale-x-100" />,
      label: t('forward'),
      run: onForward,
    },
    read: {
      icon: unread ? (
        <MailOpen className="size-4" />
      ) : (
        <Mail className="size-4" />
      ),
      label: t(unread ? 'mark_read' : 'mark_unread'),
      run: isDraft ? undefined : onRead,
    },
    reply: {
      icon: <Reply className="size-4 rtl:-scale-x-100" />,
      label: t('reply'),
      run: onReply,
    },
    reply_all: {
      icon: <ReplyAll className="size-4 rtl:-scale-x-100" />,
      label: t('reply_all'),
      run: onReplyAll,
    },
    star: {
      icon: <Star className={cn('size-4', starred && 'fill-current')} />,
      label: t(starred ? 'unstar' : 'star'),
      run: onStar,
    },
    trash: {
      icon: <Trash2 className="size-4" />,
      label: t(isDraft ? 'delete_draft' : 'trash'),
      run: canTrash ? onTrash : undefined,
    },
  };
  const available = new Set<MailThreadBarCommand>([
    ...(Object.keys(commands) as (keyof typeof commands)[]).filter(
      (command) => commands[command].run
    ),
    ...(organize ? (['labels', 'preferences'] as const) : []),
  ]);
  const plan = mailThreadBarPlan({
    available,
    control: size?.control,
    fixed: 3 + (spamAction ? 1 : 0),
    width: size?.width ?? null,
  });
  const shortcut = (command: MailThreadBarCommand | 'archive') =>
    !shortcutsEnabled
      ? undefined
      : command === 'read'
        ? unread
          ? 'Shift+I'
          : 'Shift+U'
        : SHORTCUTS[command];

  const primary =
    isDraft && onEditDraft
      ? {
          icon: <Pencil className="size-4" />,
          key: undefined,
          label: t('edit_draft'),
          pending: false,
          run: onEditDraft,
        }
      : canRestore && onRestore
        ? {
            icon: <ArchiveRestore className="size-4" />,
            key: undefined,
            label: t('restore'),
            pending: actionPending,
            run: onRestore,
          }
        : {
            icon: <Archive className="size-4" />,
            key: shortcut('archive'),
            label: t('archive'),
            pending: actionPending,
            run: onArchive,
          };
  // Archive stays reachable for a draft, whose filled button edits it.
  const archiveInMore = isDraft && Boolean(onEditDraft);

  const organizer = organize && {
    mailboxId: organize.mailboxId,
    onChanged: organize.onChanged,
    threadIds: [organize.threadId],
    workspaceId: organize.workspaceId,
  };
  // A panel whose command moved back to the bar must not reopen from More.
  if (openMenu && !plan.more.includes(openMenu)) setOpenMenu(null);
  const placement = (menu: 'labels' | 'preferences') =>
    plan.more.includes(menu)
      ? {
          onOpenChange: (open: boolean) => setOpenMenu(open ? menu : null),
          open: openMenu === menu,
          returnFocus: () =>
            row.current
              ?.querySelector<HTMLElement>('[data-mail-bar-more]')
              ?.focus(),
        }
      : undefined;
  const labelMenu = organizer ? (
    <MailLabelMenu
      key="labels"
      {...organizer}
      placement={placement('labels')}
    />
  ) : null;
  const preferenceMenu = organizer ? (
    <MailThreadPreferenceMenu
      key="preferences"
      {...organizer}
      placement={placement('preferences')}
    />
  ) : null;

  const barItem = (command: MailThreadBarCommand) => {
    if (command === 'labels') return labelMenu;
    if (command === 'preferences') return preferenceMenu;
    const { icon, label, run } = commands[command];
    const named = command === 'reply' && plan.labelled;
    const button = {
      'aria-label': label,
      'aria-pressed': command === 'star' ? starred : undefined,
      disabled: actionPending && !COMPOSES.has(command),
      onClick: run,
      shortcut: shortcut(command),
      variant:
        command === 'reply' ? ('secondary' as const) : ('ghost' as const),
    };
    return named ? (
      <MailBarButton key={command} {...button}>
        {icon}
        {label}
      </MailBarButton>
    ) : (
      <MailIconButton key={command} {...button}>
        {icon}
      </MailIconButton>
    );
  };

  const menuItem = (command: MailThreadBarCommand) => {
    if (command === 'labels' || command === 'preferences') {
      return (
        <DropdownMenuItem key={command} onSelect={() => setOpenMenu(command)}>
          {command === 'labels' ? (
            <Tag className="size-4" />
          ) : (
            <Clock className="size-4" />
          )}
          {t(command === 'labels' ? 'manage_labels' : 'thread_preferences')}
        </DropdownMenuItem>
      );
    }
    const { icon, label, run } = commands[command];
    return (
      <DropdownMenuItem
        disabled={actionPending && !COMPOSES.has(command)}
        key={command}
        onSelect={run}
        variant={command === 'trash' ? 'destructive' : 'default'}
      >
        {icon}
        {label}
      </DropdownMenuItem>
    );
  };
  const menuEmpty = !plan.more.length && !archiveInMore && !hasHtml;

  return (
    <div
      className="pointer-events-none absolute inset-x-0 bottom-[max(1rem,env(safe-area-inset-bottom))] z-20 flex justify-center px-3"
      data-toasts-above
      ref={row}
    >
      {/* Text fades out above the buttons, so none shows between or below. */}
      <div
        aria-hidden
        className="absolute inset-x-0 -bottom-[max(1rem,env(safe-area-inset-bottom))] h-[calc(max(1rem,env(safe-area-inset-bottom))+4.5rem)] bg-linear-to-t [--fade-solid:calc(100%-1.75rem)] from-[percentage:var(--fade-solid)] from-background to-transparent pointer-coarse:h-[calc(max(1rem,env(safe-area-inset-bottom))+5.5rem)]"
        data-mail-bar-fade
      />
      <FloatingBar
        aria-label={t('message_actions')}
        className="pointer-events-auto relative pointer-coarse:[--bar-control-height:2.75rem]"
      >
        <MailIconButton
          aria-label={t('back_to_messages')}
          className="lg:hidden"
          onClick={onBack}
        >
          <List className="size-4" />
        </MailIconButton>
        <MailBarButton
          aria-label={primary.label}
          disabled={primary.pending}
          iconOnly={!plan.labelled}
          onClick={primary.run}
          shortcut={primary.key}
          variant="default"
        >
          {primary.icon}
          {plan.labelled ? primary.label : null}
        </MailBarButton>
        {plan.bar.filter((command) => command !== 'trash').map(barItem)}
        {spamAction}
        {plan.bar.includes('trash') ? barItem('trash') : null}
        <div className={cn('relative', menuEmpty && 'hidden')}>
          <MailThreadMoreMenu
            appearance={hasHtml}
            keepFocus={openMenu !== null}
          >
            {plan.more.length || archiveInMore ? (
              <>
                {plan.more.map(menuItem)}
                {archiveInMore ? (
                  <DropdownMenuItem
                    disabled={actionPending}
                    onSelect={onArchive}
                  >
                    <Archive className="size-4" />
                    {t('archive')}
                  </DropdownMenuItem>
                ) : null}
              </>
            ) : null}
          </MailThreadMoreMenu>
          {plan.more.includes('labels') ? labelMenu : null}
          {plan.more.includes('preferences') ? preferenceMenu : null}
        </div>
      </FloatingBar>
    </div>
  );
}
