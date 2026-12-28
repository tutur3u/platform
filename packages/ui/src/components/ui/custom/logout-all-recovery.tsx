'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { logoutAllWebAccountsWithInternalApi } from '@tuturuuu/internal-api/auth';
import { Button } from '@tuturuuu/ui/button';
import { announceSessionEnding } from '@tuturuuu/utils/session-events';
import { resolveTuturuuuSharedCookieDomain } from '@tuturuuu/utils/shared-cookie';
import { useTranslations } from 'next-intl';
import { useSyncExternalStore } from 'react';

const prefix = 'tuturuuu_logout_all_pending.';
const deviceLifetimeSeconds = 400 * 24 * 60 * 60;

function localMarker() {
  return prefix + window.location.hostname;
}

function pendingScope() {
  let foreign = false;
  try {
    for (const item of document.cookie.split(';')) {
      const [name, value] = item.trim().split('=');
      if (!name?.startsWith(prefix) || value !== '1') continue;
      if (name === localMarker()) return 'local';
      foreign = true;
    }
  } catch {
    // Fall back to origin storage when cookies are blocked.
  }
  try {
    if (window.localStorage.getItem(localMarker()) === '1') return 'local';
  } catch {
    // Preserve any shared marker even if storage is unavailable.
  }
  return foreign ? 'foreign' : null;
}

function setMarker(pending: boolean) {
  const marker = localMarker();
  // Match the device cookie's scope. This flag contains no account data and
  // only hides the chooser. Revocation always requires the server credential.
  try {
    const shared = resolveTuturuuuSharedCookieDomain(window.location.href);
    const domain = shared ? '; Domain=' + shared.cookieDomain : '';
    const secure = shared?.secure ? '; Secure' : '';
    document.cookie =
      marker +
      '=1; Path=/; SameSite=Lax; Max-Age=' +
      (pending ? deviceLifetimeSeconds : 0) +
      domain +
      secure;
    if (pending && pendingScope() === 'local') return;
  } catch {
    // Storage restrictions must never prevent the logout request.
  }
  try {
    if (pending) window.localStorage.setItem(marker, '1');
    else window.localStorage.removeItem(marker);
  } catch {
    // The mutation still protects this page when both stores are unavailable.
  }
}

function subscribe(check: () => void) {
  window.addEventListener('focus', check);
  window.addEventListener('pageshow', check);
  window.addEventListener('storage', check);
  return () => {
    window.removeEventListener('focus', check);
    window.removeEventListener('pageshow', check);
    window.removeEventListener('storage', check);
  };
}

export function useLogoutAllPending() {
  return useSyncExternalStore(subscribe, pendingScope, () => null);
}

export function useLogoutAllRecovery(
  queryKey: readonly string[],
  refresh: () => void
) {
  const queryClient = useQueryClient();
  const interrupted = useLogoutAllPending();
  const mutation = useMutation({
    retry: false,
    networkMode: 'always',
    mutationFn: async () => {
      if (pendingScope() === 'foreign')
        throw new Error('Retry on original host');
      announceSessionEnding();
      setMarker(true);
      try {
        window.localStorage.removeItem('tuturuuu_multi_session_store');
      } catch {
        // Server revocation still has to run.
      }
      const result = await logoutAllWebAccountsWithInternalApi();
      if (result.success !== true) throw new Error('Incomplete logout');
      queryClient.removeQueries({ queryKey });
      setMarker(false);
      if (result.redirectTo) {
        window.location.replace(result.redirectTo);
        return 'redirecting' as const;
      }
      refresh();
      return 'refreshed' as const;
    },
  });

  const logoutAll = async () => {
    await mutation.mutateAsync();
  };
  const waiting = mutation.isPending || mutation.data === 'redirecting';
  return {
    logoutAll,
    recovery:
      interrupted || waiting || mutation.isError ? (
        <LogoutAllRecovery
          foreign={interrupted === 'foreign'}
          waiting={waiting}
          retry={mutation.mutate}
        />
      ) : null,
  };
}

function LogoutAllRecovery({
  foreign,
  waiting,
  retry,
}: {
  foreign: boolean;
  waiting: boolean;
  retry: () => void;
}) {
  const t = useTranslations();
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-background p-6 text-center text-foreground">
      {foreign ? (
        <p role="alert">{t('account_switcher.logout_all_original_host')}</p>
      ) : waiting ? (
        <p role="status">{t('account_switcher.please_wait')}</p>
      ) : (
        <>
          <p className="max-w-sm" role="alert">
            {t('account_switcher.logout_all_error')}
          </p>
          <Button type="button" onClick={() => retry()}>
            {t('account_switcher.logout_all_retry')}
          </Button>
        </>
      )}
    </main>
  );
}
