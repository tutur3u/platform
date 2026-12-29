'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ExternalLink, Users } from '@tuturuuu/icons';
import type {
  WebAccountMutationResponse,
  WebAccountSummary,
} from '@tuturuuu/internal-api/auth';
import { toast } from '@tuturuuu/ui/sonner';
import {
  listWebAccountsWithInternalApi,
  removeWebAccountWithInternalApi,
  switchWebAccountWithInternalApi,
} from '@tuturuuu/internal-api/auth';
import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuPortal,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from '@tuturuuu/ui/dropdown-menu';
import { resolveUserDisplayName } from '@tuturuuu/utils/name-helper';
import { announceSessionEnding } from '@tuturuuu/utils/session-events';
import {
  AccountSwitcherAvatar,
  ManageAccountsItem,
  RemoveAccountSubmenu,
} from './account-switcher-items';
import {
  carrySessionEndNotice,
  showSessionEndNotice,
} from './session-end-notice';

interface SatelliteAccountSwitcherMenuProps {
  /** The central web origin; empty when the menu runs inside the web app. */
  centralUrl: string;
  workspaceId?: string;
  currentRoute?: string;
  t: (
    key:
      | 'accounts'
      | 'current_account'
      | 'manage_accounts'
      | 'please_wait'
      | 'remove_account'
      | 'session_end_unconfirmed'
      | 'switch_account'
      | 'switch_account_error'
      | 'unknown_user'
  ) => string;
  /** Runs after a switch, or after removing the active account. Reloads by default. */
  onAccountChanged?: (response: WebAccountMutationResponse) => void;
  /** Opens account management in-app instead of the central settings link. */
  onManageAccounts?: () => void;
  /** Shares a host's accounts query, so every account list updates together. */
  queryKey?: readonly unknown[];
}

const accountQueryKey = (centralUrl: string) =>
  ['satellite', 'web-accounts', centralUrl] as const;

function accountLabel(account: WebAccountSummary, fallback: string) {
  return resolveUserDisplayName(
    { displayName: account.metadata.displayName, email: account.email },
    { fallback }
  );
}

export function webAccountSettingsUrl(
  centralUrl: string,
  workspaceId?: string
) {
  let end = centralUrl.length;
  while (end > 0 && centralUrl[end - 1] === '/') end -= 1;

  const baseUrl = centralUrl.slice(0, end);
  if (!workspaceId) return `${baseUrl}/add-account`;

  return `${baseUrl}/${encodeURIComponent(workspaceId)}?settingsDialog=open&settingsTab=accounts`;
}

export function SatelliteAccountSwitcherMenu({
  centralUrl,
  workspaceId,
  currentRoute,
  t,
  onAccountChanged = () => window.location.reload(),
  onManageAccounts,
  queryKey: hostQueryKey,
}: SatelliteAccountSwitcherMenuProps) {
  const queryClient = useQueryClient();
  const queryKey = hostQueryKey ?? accountQueryKey(centralUrl);
  const accountsQuery = useQuery({
    queryFn: () =>
      listWebAccountsWithInternalApi({ baseUrl: centralUrl || undefined }),
    queryKey,
    retry: 1,
    refetchOnWindowFocus: 'always',
    staleTime: 30_000,
  });
  const invalidateAccounts = () => queryClient.invalidateQueries({ queryKey });
  const switchMutation = useMutation({
    mutationFn: (accountId: string) =>
      switchWebAccountWithInternalApi(
        accountId,
        {
          currentRoute:
            currentRoute ?? window.location.pathname + window.location.search,
        },
        { baseUrl: centralUrl || undefined }
      ),
    onSuccess: async (response) => {
      if (!response.success) {
        toast.error(t('switch_account_error'), {
          description: response.error,
        });
        void invalidateAccounts();
        return;
      }
      announceSessionEnding();
      await invalidateAccounts();
      onAccountChanged(response);
    },
    onError: (error) => {
      toast.error(t('switch_account_error'), {
        description: error.message,
      });
    },
  });
  const removeMutation = useMutation({
    mutationFn: (accountId: string) =>
      removeWebAccountWithInternalApi(accountId, {
        baseUrl: centralUrl || undefined,
      }),
    onSuccess: async (response) => {
      const changed =
        response.redirectTo === '/login' ||
        (response.success &&
          (response.accountId ||
            response.activeAccountId !== accountsQuery.data?.activeAccountId));
      if (changed) announceSessionEnding();
      await invalidateAccounts();
      if (response.revocationUnconfirmed) {
        const tell = changed ? carrySessionEndNotice : showSessionEndNotice;
        tell(t('session_end_unconfirmed'));
      }
      if (changed) onAccountChanged(response);
    },
  });
  const accounts = accountsQuery.data?.accounts ?? [];
  const activeAccountId = accountsQuery.data?.activeAccountId ?? null;
  const isMutating = switchMutation.isPending || removeMutation.isPending;

  if (accountsQuery.isLoading) {
    return (
      <DropdownMenuItem disabled>
        <Users className="h-4 w-4 text-dynamic-orange" />
        <span>{t('please_wait')}</span>
      </DropdownMenuItem>
    );
  }

  if (accounts.length === 0) {
    return (
      <ManageAccountsItem
        href={webAccountSettingsUrl(centralUrl, workspaceId)}
        icon={<Users className="h-4 w-4 text-dynamic-orange" />}
        label={t('manage_accounts')}
        onOpen={onManageAccounts}
      />
    );
  }

  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <Users className="h-4 w-4 text-dynamic-orange" />
        <span>{t('switch_account')}</span>
      </DropdownMenuSubTrigger>
      <DropdownMenuPortal>
        <DropdownMenuSubContent sideOffset={4} className="w-72">
          <DropdownMenuLabel>{t('accounts')}</DropdownMenuLabel>
          {accounts.map((account) => {
            const isActive = account.id === activeAccountId;
            const label = accountLabel(account, t('unknown_user'));

            return (
              <DropdownMenuItem
                key={account.id}
                disabled={isActive || isMutating}
                onSelect={() => {
                  if (!isActive) switchMutation.mutate(account.id);
                }}
              >
                <AccountSwitcherAvatar
                  avatarUrl={account.metadata.avatarUrl}
                  name={label}
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{label}</span>
                  {account.email && (
                    <span className="block truncate text-xs opacity-70">
                      {account.email}
                    </span>
                  )}
                </span>
                {isActive && <Check className="h-4 w-4" />}
              </DropdownMenuItem>
            );
          })}
          <DropdownMenuSeparator />
          <RemoveAccountSubmenu
            accounts={accounts.map((account) => ({
              id: account.id,
              label:
                account.id === activeAccountId
                  ? t('current_account')
                  : accountLabel(account, t('unknown_user')),
            }))}
            activeAccountId={activeAccountId}
            disabled={isMutating}
            label={t('remove_account')}
            onRemove={(accountId) => removeMutation.mutate(accountId)}
          />
          <ManageAccountsItem
            href={webAccountSettingsUrl(centralUrl, workspaceId)}
            icon={<ExternalLink className="h-4 w-4" />}
            label={t('manage_accounts')}
            onOpen={onManageAccounts}
          />
        </DropdownMenuSubContent>
      </DropdownMenuPortal>
    </DropdownMenuSub>
  );
}
