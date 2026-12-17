'use client';

import UserNavClient from '@tuturuuu/satellite/user-nav-client';
import type { WorkspaceUser } from '@tuturuuu/types/primitives/WorkspaceUser';
import { parseAsString, parseAsStringLiteral, useQueryState } from 'nuqs';
import { useConnectedMailAccounts } from './connected-mail-accounts';
import { MailMailboxSwitcher } from './mail-mailbox-switcher';
import { useMailSource } from './mail-source';
import { resolveConnectedAccountId } from './mail-source-selection';
import { useMailboxSelection } from './mailbox-selection';
import { useMailSelectSource } from './use-mail-select-source';

const urlOptions = {
  history: 'replace',
  scroll: false,
  shallow: true,
} as const;

/**
 * The account menu in the sidebar footer. It shows the identity Mail is acting
 * as, which is the open mailbox, and lists every mailbox to switch to.
 */
export function MailUserNav({
  hideMetadata = true,
  locale,
  user,
  workspaceId,
}: {
  hideMetadata?: boolean;
  locale: string | undefined;
  user: WorkspaceUser | null;
  workspaceId: string;
}) {
  const { activeMailbox, activeMailboxId, bootstrapQuery, mailboxes } =
    useMailboxSelection();
  const { accountId: requestedAccountId, source } = useMailSource();
  const { query: accountsQuery } = useConnectedMailAccounts(workspaceId);
  const selectSource = useMailSelectSource();
  const [, setMailSettings] = useQueryState(
    'mailSettings',
    parseAsStringLiteral(['open']).withOptions(urlOptions)
  );
  const [, setMailSettingsTab] = useQueryState(
    'mailSettingsTab',
    parseAsString.withOptions(urlOptions)
  );
  const [, setCreateShared] = useQueryState(
    'mailCreateShared',
    parseAsStringLiteral(['open']).withOptions(urlOptions)
  );
  const accounts = accountsQuery.data ?? [];
  const accountId = resolveConnectedAccountId(
    accountsQuery.data,
    requestedAccountId
  );
  const activeAccount =
    source === 'connected'
      ? (accounts.find(({ id }) => id === accountId) ?? null)
      : null;
  const userName = user?.display_name || user?.handle || '';
  const identity = mailIdentity({
    account: activeAccount,
    mailbox: source === 'managed' ? (activeMailbox ?? null) : null,
    user: { avatarUrl: user?.avatar_url ?? null, name: userName },
  });

  return (
    <UserNavClient
      hideMetadata={hideMetadata}
      identity={identity ?? undefined}
      locale={locale}
      menuClassName="w-72"
      menuHeader={
        user ? (
          <MailMailboxSwitcher
            onCreateShared={() => void setCreateShared('open')}
            onManage={() => {
              void setMailSettingsTab('source');
              void setMailSettings('open');
            }}
            onSelect={selectSource}
            state={{
              accountId,
              accounts,
              canCreateShared:
                bootstrapQuery.data?.canCreateSharedMailbox === true,
              loading: bootstrapQuery.isLoading,
              mailboxId: activeMailboxId ?? null,
              mailboxes,
              source,
            }}
          />
        ) : null
      }
      user={user}
    />
  );
}

/**
 * A shared mailbox shows its own name and address. The personal mailbox and
 * connected accounts keep the person's name and avatar with that address.
 */
export function mailIdentity({
  account,
  mailbox,
  user,
}: {
  account: { address: string } | null;
  mailbox: { address: string; displayName: string; type: string } | null;
  user: { avatarUrl: string | null; name: string };
}) {
  if (mailbox?.type === 'shared') {
    return {
      avatarUrl: null,
      email: mailbox.address,
      name: mailbox.displayName,
    };
  }
  if (mailbox) {
    return {
      avatarUrl: user.avatarUrl,
      email: mailbox.address,
      name: user.name || mailbox.displayName,
    };
  }
  if (account) {
    return {
      avatarUrl: user.avatarUrl,
      email: account.address,
      name: user.name || account.address,
    };
  }
  return null;
}
