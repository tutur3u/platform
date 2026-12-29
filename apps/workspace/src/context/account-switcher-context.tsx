'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  SaveCurrentWebAccountPayload,
  WebAccountMutationResponse,
  WebAccountSummary,
} from '@tuturuuu/internal-api/auth';
import {
  listWebAccountsWithInternalApi,
  logoutAllWebAccountsWithInternalApi,
  logoutCurrentWebAccountWithInternalApi,
  removeWebAccountWithInternalApi,
  saveCurrentWebAccountWithInternalApi,
  switchWebAccountWithInternalApi,
  updateCurrentWebAccountWithInternalApi,
} from '@tuturuuu/internal-api/auth';
import {
  carrySessionEndNotice,
  showSessionEndNotice,
} from '@tuturuuu/ui/custom/session-end-notice';
import {
  announceLogoutRecovery,
  announceSessionEnding,
  announceSessionEndingToOtherWindows,
} from '@tuturuuu/utils/session-events';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import {
  createContext,
  type JSX,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
} from 'react';
import { isPersistableMultiAccountRoutePath } from '@/lib/auth/account-switch-routes';

// Shared by the account menu, Settings and the Cmd+Shift+A dialog, so they
// list the same accounts.
export const ACCOUNTS_QUERY_KEY = ['auth', 'web-accounts'] as const;
const ACCOUNT_LOGOUT_TIME_LIMIT_MS = 10_000;
const LEGACY_MULTI_SESSION_STORAGE_KEY = 'tuturuuu_multi_session_store';

export interface AccountOperationResult {
  accountId?: string;
  diagnosticCode?: string;
  error?: string;
  errorCode?: WebAccountMutationResponse['errorCode'];
  redirectTo?: string;
  requiresReauth?: boolean;
  revocationUnconfirmed?: boolean;
  success: boolean;
}

export interface AddAccountOptions {
  route?: string | null;
  returnUrl?: string | null;
  switchImmediately?: boolean;
}

export interface SwitchAccountOptions {
  targetRoute?: string;
  targetWorkspaceId?: string;
}

interface AccountSwitcherContextValue {
  accounts: WebAccountSummary[];
  activeAccountId: string | null;
  addAccount: (options?: AddAccountOptions) => Promise<AccountOperationResult>;
  isInitialized: boolean;
  isLoading: boolean;
  /** Opens the next page, or rejects when the account was not logged out. */
  logout: () => Promise<void>;
  logoutAll: () => Promise<void>;
  refreshAccounts: () => Promise<void>;
  removeAccount: (accountId: string) => Promise<AccountOperationResult>;
  switchAccount: (
    accountId: string,
    options?: SwitchAccountOptions
  ) => Promise<AccountOperationResult>;
  updateWorkspaceContext: (
    workspaceId: string,
    route?: string
  ) => Promise<void>;
}

const AccountSwitcherContext = createContext<
  AccountSwitcherContextValue | undefined
>(undefined);

interface AccountSwitcherProviderProps {
  children: ReactNode;
}

function toAccountOperationResult(
  response: WebAccountMutationResponse
): AccountOperationResult {
  return {
    accountId: response.accountId,
    diagnosticCode: response.diagnosticCode,
    error: response.error,
    errorCode: response.errorCode,
    redirectTo: response.redirectTo,
    requiresReauth: response.requiresReauth,
    revocationUnconfirmed: response.revocationUnconfirmed,
    success: response.success,
  };
}

function getRedirectTarget(response: AccountOperationResult) {
  return response.redirectTo && response.redirectTo.trim().length > 0
    ? response.redirectTo
    : null;
}

async function retryDeviceLogout(unconfirmed: string) {
  const response = await logoutAllWebAccountsWithInternalApi({
    signal: AbortSignal.timeout(ACCOUNT_LOGOUT_TIME_LIMIT_MS),
    maxRetries: 0,
  });
  if (response.revocationUnconfirmed) carrySessionEndNotice(unconfirmed);
  window.location.reload();
}

export function AccountSwitcherProvider({
  children,
}: AccountSwitcherProviderProps): JSX.Element {
  const t = useTranslations();
  const queryClient = useQueryClient();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const lastSyncedRouteRef = useRef<string | null>(null);

  const currentRoute = useMemo(() => {
    const queryString = searchParams.toString();
    return `${pathname}${queryString ? `?${queryString}` : ''}`;
  }, [pathname, searchParams]);
  const currentPersistableRoute = useMemo(
    () =>
      isPersistableMultiAccountRoutePath(currentRoute) ? currentRoute : null,
    [currentRoute]
  );

  const accountsQuery = useQuery({
    queryFn: () => listWebAccountsWithInternalApi(),
    queryKey: ACCOUNTS_QUERY_KEY,
    refetchOnWindowFocus: 'always',
    retry: 1,
    staleTime: 0,
  });

  const invalidateAccounts = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: ACCOUNTS_QUERY_KEY });
  }, [queryClient]);

  const navigateAfterMutation = useCallback(
    async (response: AccountOperationResult) => {
      await invalidateAccounts();
      const target = getRedirectTarget(response);
      if (response.revocationUnconfirmed) {
        const tell = target ? carrySessionEndNotice : showSessionEndNotice;
        tell(t('account_switcher.session_end_unconfirmed'));
      }

      if (target) {
        window.location.assign(target);
        return;
      }

      router.refresh();
    },
    [invalidateAccounts, router, t]
  );

  const saveCurrentMutation = useMutation({
    mutationFn: (payload?: SaveCurrentWebAccountPayload) =>
      saveCurrentWebAccountWithInternalApi(payload),
    onSuccess: () => invalidateAccounts(),
  });
  const updateCurrentMutation = useMutation({
    mutationFn: (
      payload: Parameters<typeof updateCurrentWebAccountWithInternalApi>[0]
    ) => updateCurrentWebAccountWithInternalApi(payload),
    onSuccess: () => invalidateAccounts(),
  });
  const switchMutation = useMutation({
    mutationFn: ({
      accountId,
      targetRoute,
    }: {
      accountId: string;
      targetRoute?: string;
    }) =>
      switchWebAccountWithInternalApi(accountId, {
        currentRoute,
        targetRoute,
      }),
  });
  const removeMutation = useMutation({
    mutationFn: (accountId: string) =>
      removeWebAccountWithInternalApi(accountId),
  });
  const logoutMutation = useMutation({
    // Offline, it fails at once instead of waiting and running later.
    networkMode: 'always',
    mutationFn: () =>
      logoutCurrentWebAccountWithInternalApi({
        signal: AbortSignal.timeout(ACCOUNT_LOGOUT_TIME_LIMIT_MS),
      }),
  });
  const logoutAllMutation = useMutation({
    mutationFn: () =>
      logoutAllWebAccountsWithInternalApi({
        signal: AbortSignal.timeout(ACCOUNT_LOGOUT_TIME_LIMIT_MS),
        maxRetries: 0,
      }),
    retry: false,
    networkMode: 'always',
    // Refresh the list without navigating away from the retry dialog.
    onError: () => {
      void invalidateAccounts().catch(() => {});
    },
  });

  useEffect(() => {
    try {
      window.localStorage.removeItem(LEGACY_MULTI_SESSION_STORAGE_KEY);
    } catch {
      // The server-side account vault works without access to browser storage.
    }
  }, []);

  useEffect(() => {
    const activeAccountId = accountsQuery.data?.activeAccountId;

    if (
      !activeAccountId ||
      !currentPersistableRoute ||
      lastSyncedRouteRef.current === currentPersistableRoute
    ) {
      return;
    }

    lastSyncedRouteRef.current = currentPersistableRoute;
    updateCurrentMutation.mutate({
      route: currentPersistableRoute,
    });
  }, [
    accountsQuery.data?.activeAccountId,
    currentPersistableRoute,
    updateCurrentMutation,
  ]);

  const addAccount = useCallback(
    async (
      options: AddAccountOptions = {}
    ): Promise<AccountOperationResult> => {
      try {
        const { switchImmediately: shouldNavigate, ...payload } = options;
        const route =
          payload.route ??
          payload.returnUrl ??
          currentPersistableRoute ??
          currentRoute;
        const response = await saveCurrentMutation.mutateAsync({
          ...payload,
          route,
        });
        const result = toAccountOperationResult(response);

        if (shouldNavigate) {
          await navigateAfterMutation(result);
        }

        return result;
      } catch (error) {
        return {
          error:
            error instanceof Error ? error.message : 'Failed to add account',
          success: false,
        };
      }
    },
    [
      currentPersistableRoute,
      currentRoute,
      navigateAfterMutation,
      saveCurrentMutation,
    ]
  );

  const switchAccount = useCallback(
    async (
      accountId: string,
      options: SwitchAccountOptions = {}
    ): Promise<AccountOperationResult> => {
      const targetRoute =
        options.targetRoute ??
        (options.targetWorkspaceId
          ? `/${options.targetWorkspaceId}`
          : undefined);

      try {
        const response = await switchMutation.mutateAsync({
          accountId,
          targetRoute,
        });
        const result = toAccountOperationResult(response);

        if (result.success) {
          announceSessionEnding();
          await navigateAfterMutation(result);
        } else {
          // A switch usually fails because the stored session died, and the
          // server drops that account when it does. Re-read the list so the
          // dead entry disappears instead of staying clickable and reporting
          // "account not found" on every retry.
          await invalidateAccounts();
        }

        return result;
      } catch (error) {
        return {
          error:
            error instanceof Error ? error.message : 'Failed to switch account',
          success: false,
        };
      }
    },
    [invalidateAccounts, navigateAfterMutation, switchMutation]
  );

  const removeAccount = useCallback(
    async (accountId: string): Promise<AccountOperationResult> => {
      try {
        const active = accountsQuery.data?.activeAccountId;
        const response = await removeMutation.mutateAsync(accountId);
        if (
          response.redirectTo === '/login' ||
          (response.success &&
            (response.accountId || active !== response.activeAccountId))
        ) {
          announceSessionEnding();
        }
        const result = toAccountOperationResult(response);

        if (result.success) {
          await navigateAfterMutation(result);
        } else if (result.revocationUnconfirmed) {
          showSessionEndNotice(t('account_switcher.session_end_unconfirmed'));
        }

        return result;
      } catch (error) {
        return {
          error:
            error instanceof Error ? error.message : 'Failed to remove account',
          success: false,
        };
      }
    },
    [
      accountsQuery.data?.activeAccountId,
      navigateAfterMutation,
      removeMutation,
      t,
    ]
  );

  const updateWorkspaceContext = useCallback(
    async (workspaceId: string, route?: string) => {
      await updateCurrentMutation.mutateAsync({
        route: route ?? currentRoute,
        workspaceId,
      });
    },
    [currentRoute, updateCurrentMutation]
  );

  const logout = useCallback(async () => {
    announceSessionEndingToOtherWindows();
    const result = toAccountOperationResult(await logoutMutation.mutateAsync());
    const target = getRedirectTarget(result);
    if (result.revocationUnconfirmed && (target || result.success))
      carrySessionEndNotice(t('account_switcher.session_end_unconfirmed'));
    if (target) window.location.assign(target);
    else if (result.success) window.location.reload();
    else throw new Error(result.error ?? 'Failed to log out account');
  }, [logoutMutation, t]);

  const logoutAll = useCallback(async () => {
    announceSessionEnding();
    try {
      window.localStorage.removeItem(LEGACY_MULTI_SESSION_STORAGE_KEY);
    } catch {
      // Storage can throw SecurityError. Server revocation still has to run.
    }

    const response = await logoutAllMutation
      .mutateAsync()
      .catch((error: unknown) => {
        // The bridge has retired Settings. Keep only the recovery action in
        // the document shell, without retaining the outgoing account list.
        announceLogoutRecovery({
          message: t('account_switcher.logout_all_error'),
          retryLabel: t('account_switcher.logout_all_retry'),
          confirmation: t('account_switcher.logout_all_confirm'),
          confirmLabel: t('account_switcher.logout_all'),
          cancelLabel: t('common.cancel'),
          pendingLabel: t('account_switcher.please_wait'),
          retry: () =>
            retryDeviceLogout(t('account_switcher.session_end_unconfirmed')),
        });
        throw error;
      });
    void invalidateAccounts().catch(() => {});
    const target = getRedirectTarget(toAccountOperationResult(response));
    if (response.revocationUnconfirmed) {
      const tell = target ? carrySessionEndNotice : showSessionEndNotice;
      tell(t('account_switcher.session_end_unconfirmed'));
    }
    if (target) window.location.assign(target);
    else router.refresh();
  }, [logoutAllMutation, invalidateAccounts, router, t]);

  const refreshAccounts = useCallback(async () => {
    await invalidateAccounts();
  }, [invalidateAccounts]);

  const value: AccountSwitcherContextValue = {
    accounts: accountsQuery.data?.accounts ?? [],
    activeAccountId: accountsQuery.data?.activeAccountId ?? null,
    addAccount,
    isInitialized: !accountsQuery.isLoading,
    isLoading:
      accountsQuery.isLoading ||
      saveCurrentMutation.isPending ||
      updateCurrentMutation.isPending ||
      switchMutation.isPending ||
      removeMutation.isPending ||
      logoutMutation.isPending ||
      logoutAllMutation.isPending,
    logout,
    logoutAll,
    refreshAccounts,
    removeAccount,
    switchAccount,
    updateWorkspaceContext,
  };

  return (
    <AccountSwitcherContext.Provider value={value}>
      {children}
    </AccountSwitcherContext.Provider>
  );
}

export function useAccountSwitcher(): AccountSwitcherContextValue {
  const context = useContext(AccountSwitcherContext);

  if (!context) {
    throw new Error(
      'useAccountSwitcher must be used within AccountSwitcherProvider'
    );
  }

  return context;
}
