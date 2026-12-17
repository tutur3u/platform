'use client';

import { Mail, Plus, Settings, Users } from '@tuturuuu/icons';
import type { ConnectedMailAccount, MailMailbox } from '@tuturuuu/internal-api';
import {
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
} from '@tuturuuu/ui/dropdown-menu';
import { LoadingPlaceholder } from '@tuturuuu/ui/loading-placeholder';
import { useTranslations } from 'next-intl';
import {
  formatUnreadCount,
  sidebarMailboxes,
} from './mail-shared-mailbox-model';
import type { MailSelection } from './mail-source-selection';

export type MailMailboxSwitcherState = {
  accountId: string | null;
  accounts: ConnectedMailAccount[];
  canCreateShared: boolean;
  loading: boolean;
  mailboxId: string | null;
  mailboxes: MailMailbox[];
  source: 'connected' | 'managed';
};

const managedKey = (id: string) => `managed:${id}`;
const connectedKey = (id: string) => `connected:${id}`;

export function selectionFromKey(key: string): MailSelection | null {
  const [kind, id] = key.split(':');
  if (!id) return null;
  if (kind === 'managed') return { kind: 'managed', mailboxId: id };
  if (kind === 'connected') return { accountId: id, kind: 'connected' };
  return null;
}

/**
 * Mailbox and account choices at the top of the account menu. Radio items keep
 * arrow-key navigation and type-ahead from the menu, and announce the open
 * mailbox as checked.
 */
export function MailMailboxSwitcher({
  onCreateShared,
  onManage,
  onSelect,
  state,
}: {
  onCreateShared: () => void;
  onManage: () => void;
  onSelect: (selection: MailSelection) => void;
  state: MailMailboxSwitcherState;
}) {
  const t = useTranslations('mail');
  const { accounts, loading, mailboxes } = state;
  const rows = sidebarMailboxes(mailboxes);
  const value =
    state.source === 'managed' && state.mailboxId
      ? managedKey(state.mailboxId)
      : state.source === 'connected' && state.accountId
        ? connectedKey(state.accountId)
        : '';
  const providerLabel = (provider: ConnectedMailAccount['provider']) =>
    provider === 'google' ? t('provider_google') : t('provider_microsoft');

  return (
    <>
      <DropdownMenuLabel variant="hint">{t('mailboxes')}</DropdownMenuLabel>
      <div className="max-h-[min(22rem,50vh)] overflow-y-auto">
        {loading && rows.length === 0 ? (
          <div className="px-2 py-1.5">
            <LoadingPlaceholder className="w-40" srLabel={t('loading')} />
          </div>
        ) : rows.length === 0 && accounts.length === 0 ? (
          <p className="px-2 py-1.5 text-muted-foreground text-sm">
            {t('no_mailboxes')}
          </p>
        ) : (
          <DropdownMenuRadioGroup
            aria-label={t('switch_mailbox')}
            onValueChange={(next) => {
              const selection = selectionFromKey(next);
              if (selection) onSelect(selection);
            }}
            value={value}
          >
            {rows.map((mailbox) => (
              <SwitcherItem
                badge={
                  mailbox.type === 'personal' ? t('personal_mailbox') : null
                }
                icon={mailbox.type === 'shared' ? Users : Mail}
                key={mailbox.id}
                subtitle={mailbox.address}
                title={mailbox.displayName}
                unread={mailbox.unreadCount ?? 0}
                unreadLabel={t('sidebar_mailbox_unread', {
                  count: mailbox.unreadCount ?? 0,
                  name: mailbox.displayName,
                })}
                value={managedKey(mailbox.id)}
              />
            ))}
            {accounts.map((account) => (
              <SwitcherItem
                badge={providerLabel(account.provider)}
                icon={Mail}
                key={account.id}
                subtitle={account.address}
                title={account.address.split('@')[0] ?? account.address}
                unread={0}
                value={connectedKey(account.id)}
              />
            ))}
          </DropdownMenuRadioGroup>
        )}
      </div>
      <DropdownMenuGroup>
        {state.canCreateShared ? (
          <DropdownMenuItem onSelect={onCreateShared}>
            <Plus className="size-4" />
            {t('shared_mailbox_create.title')}
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem onSelect={onManage}>
          <Settings className="size-4" />
          {t('manage_accounts')}
        </DropdownMenuItem>
      </DropdownMenuGroup>
      <DropdownMenuSeparator />
    </>
  );
}

function SwitcherItem({
  badge,
  icon: Icon,
  subtitle,
  title,
  unread,
  unreadLabel,
  value,
}: {
  badge: string | null;
  icon: typeof Mail;
  subtitle: string;
  title: string;
  unread: number;
  unreadLabel?: string;
  value: string;
}) {
  return (
    <DropdownMenuRadioItem
      aria-label={unread > 0 && unreadLabel ? unreadLabel : undefined}
      textValue={`${title} ${subtitle}`}
      value={value}
    >
      <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-accent text-accent-foreground">
        <Icon className="size-3.5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span className="truncate font-medium text-sm">{title}</span>
          {badge ? (
            <span className="shrink-0 rounded-full border bg-muted px-1.5 font-medium text-muted-foreground text-xs leading-4">
              {badge}
            </span>
          ) : null}
        </span>
        <span className="block truncate text-muted-foreground text-xs">
          {subtitle}
        </span>
      </span>
      {unread > 0 ? (
        <span
          aria-hidden
          className="shrink-0 rounded-full bg-foreground px-1.5 py-0.5 text-background text-xs tabular-nums leading-none"
        >
          {formatUnreadCount(unread)}
        </span>
      ) : null}
    </DropdownMenuRadioItem>
  );
}
