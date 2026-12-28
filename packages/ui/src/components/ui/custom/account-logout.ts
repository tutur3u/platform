import { listWebAccountsWithInternalApi } from '@tuturuuu/internal-api/auth';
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

/** A page restored by the Back button still shows the account that left. */
function reloadWhenRestored(event: PageTransitionEvent) {
  if (event.persisted) window.location.reload();
}

// The logout endpoint acts on whoever is active when it runs. A fresh list
// cannot make a second call safe, even if the same account is still visible.
async function checkOutcome(original: string | null) {
  const active = await readActiveAccount();
  if (active && original && active !== original) return 'changed' as const;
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
    changed: string;
    reload: string;
  };
}) {
  if (running) return;
  running = true;
  const { accountId, copy, logout } = options;
  toast.loading(copy.running, { id: TOAST_ID, action: undefined });
  try {
    if (attempt) {
      const outcome = await checkOutcome(attempt.accountId);
      if (outcome) {
        running = false;
        toast.error(outcome === 'changed' ? copy.changed : copy.signedIn, {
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
    // Staying at a beforeunload prompt cancels navigation without throwing.
    const timer = window.setTimeout(() => {
      window.removeEventListener('pagehide', cancel);
      offerCheck();
    }, 5000);
    function cancel() {
      window.clearTimeout(timer);
    }
    window.addEventListener('pagehide', cancel, { once: true });
  } catch {
    offerCheck();
  }

  function offerCheck() {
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
