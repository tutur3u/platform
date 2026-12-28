import {
  listWebAccountsWithInternalApi,
  switchWebAccountWithInternalApi,
} from '@tuturuuu/internal-api/auth';
import { InternalApiError } from '@tuturuuu/internal-api/client';
import { getCurrentUserProfile } from '@tuturuuu/internal-api/users';
import { toast } from '@tuturuuu/ui/sonner';
import { announceSessionEnding } from '@tuturuuu/utils/session-events';

const TIME_LIMIT_MS = 10_000;
const TOAST_ID = 'account-logout';

let running = false;
// A missing account ID still represents an attempt in this document.
let attempt: { accountId: string | null } | undefined;

async function readActiveAccount() {
  const { accounts, activeAccountId } = await listWebAccountsWithInternalApi({
    signal: AbortSignal.timeout(TIME_LIMIT_MS),
  });
  if (!Array.isArray(accounts)) throw new Error('Account list unavailable');
  return activeAccountId;
}

/**
 * Signs this browser in to the account that the server has moved on to. A plain
 * reload would not do: without the server's answer, the browser still has the
 * session of the account that left.
 */
async function openAccount(accountId: string) {
  const result = await switchWebAccountWithInternalApi(
    accountId,
    {},
    { signal: AbortSignal.timeout(TIME_LIMIT_MS) }
  );
  if (!result.success) throw new Error('Account unavailable');
  announceSessionEnding();
  if (result.redirectTo) window.location.assign(result.redirectTo);
  else window.location.reload();
}

/** A page restored by the Back button still shows the account that left. */
function reloadWhenRestored(event: PageTransitionEvent) {
  if (event.persisted) window.location.reload();
}

// The logout endpoint acts on whoever is active when it runs. A fresh list
// cannot make a second call safe, even if the same account is still visible.
async function checkOutcome(original: string | null) {
  const active = await readActiveAccount();
  if (active && original && active !== original) return openAccount(active);
  if (active) return 'signed-in' as const;
  if (active !== null) throw new Error('Account list unavailable');

  // An empty saved-account list alone says nothing about browser sign-in.
  try {
    await getCurrentUserProfile({ signal: AbortSignal.timeout(TIME_LIMIT_MS) });
  } catch (error) {
    if (!(error instanceof InternalApiError) || error.status !== 401)
      throw error;
    announceSessionEnding();
    window.location.assign('/login');
    return;
  }
  return 'signed-in' as const;
}

export async function runAccountLogout(options: {
  accountId: string | null;
  logout: () => Promise<void>;
  copy: {
    running: string;
    failed: string;
    retry: string;
    signedIn: string;
    reload: string;
  };
}) {
  if (running) return;
  running = true;
  const { accountId, copy, logout } = options;
  toast.loading(copy.running, { id: TOAST_ID, action: undefined });
  try {
    if (attempt) {
      if ((await checkOutcome(attempt.accountId)) === 'signed-in') {
        running = false;
        toast.error(copy.signedIn, {
          id: TOAST_ID,
          duration: Number.POSITIVE_INFINITY,
          action: {
            label: copy.reload,
            onClick: (event) => {
              event.preventDefault();
              window.location.reload();
            },
          },
        });
        return;
      }
    } else {
      attempt = { accountId };
      await logout();
    }
    window.addEventListener('pageshow', reloadWhenRestored);
  } catch {
    running = false;
    toast.error(copy.failed, {
      id: TOAST_ID,
      duration: Number.POSITIVE_INFINITY,
      action: {
        label: copy.retry,
        onClick: (event) => {
          // Keeps the message open, so it can show the next state.
          event.preventDefault();
          void runAccountLogout(options);
        },
      },
    });
  }
}
