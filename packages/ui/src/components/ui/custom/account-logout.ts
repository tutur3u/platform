import {
  listWebAccountsWithInternalApi,
  switchWebAccountWithInternalApi,
} from '@tuturuuu/internal-api/auth';
import { toast } from '@tuturuuu/ui/sonner';
import { announceSessionEnding } from '@tuturuuu/utils/session-events';

const TIME_LIMIT_MS = 10_000;
const TOAST_ID = 'account-logout';

let running = false;
/** The account whose log out did not get an answer that it worked. */
let unconfirmed: string | null = null;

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

/**
 * Logs out once at a time and shows how it goes. `logout` rejects when it
 * failed, and otherwise opens the next page; until then, further presses do
 * nothing. After a failure, the next try first asks which account is active,
 * because the earlier one may have worked without an answer: when the server has
 * moved on to another account, it opens that one and logs out nobody else.
 */
export async function runAccountLogout(options: {
  accountId: string | null;
  logout: () => Promise<void>;
  copy: { running: string; failed: string; retry: string };
}) {
  if (running) return;
  running = true;
  const { accountId, copy, logout } = options;
  toast.loading(copy.running, { id: TOAST_ID, action: undefined });
  try {
    const active = unconfirmed && (await readActiveAccount());
    if (active && active !== unconfirmed) {
      await openAccount(active);
    } else {
      unconfirmed ??= accountId;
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
