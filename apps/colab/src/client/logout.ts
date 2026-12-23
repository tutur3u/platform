import { logoutCurrentWebAccountWithInternalApi } from '@tuturuuu/internal-api/auth';
import { colabRequest } from '@tuturuuu/internal-api/colab';
import type { Identity } from '@tuturuuu/multiplayer';
import { toast } from '@tuturuuu/ui/sonner';

const centralUrl = 'https://tuturuuu.com';
const timeLimitMs = 10_000;
const toastId = 'logout';

type Session = { identity: Identity | null } | undefined;

let running = false;
/** The account the central service has logged out since this page opened. */
let ended: { id: string | undefined } | null = null;

/**
 * The central service moves on to the next stored account after each log out,
 * so asking it again for the same account would end that one too.
 */
function endedCentrally(session: Session) {
  const id = session?.identity?.id;
  return ended !== null && (!ended.id || !id || ended.id === id);
}

/**
 * Ends the session and returns the next page. Only an answer without an
 * account means a guest: with no answer at all, the person may be signed in.
 */
export async function logout(
  session: Session,
  { colabOnly = false } = {}
): Promise<string> {
  const guest = session !== undefined && !session.identity?.email;
  // Colab's own session ends last: until the central one has ended, any Colab
  // request would start a new one. The limits keep a slow service from blocking.
  if (!guest && !colabOnly && !endedCentrally(session)) {
    const result = await logoutCurrentWebAccountWithInternalApi({
      baseUrl: centralUrl,
      signal: AbortSignal.timeout(timeLimitMs),
    }).catch(() => null);
    if (result?.success) ended = { id: session?.identity?.id };
  }
  await colabRequest(
    '/logout',
    {},
    {
      signal: AbortSignal.timeout(timeLimitMs),
    }
  );
  return guest ? '/' : `${centralUrl}/logout?from=Colab`;
}

/** A page restored by the Back button still shows the session that ended. */
function reloadWhenRestored(event: PageTransitionEvent) {
  if (event.persisted) location.reload();
}

/**
 * Logs out and opens the next page, or says that it failed and offers another
 * try, which leaves the central service alone. One message shows the state, and
 * further presses are ignored until the next page opens.
 */
export async function logoutAndLeave(
  session: Session,
  copy: { loggingOut: string; logoutFailed: string; retry: string },
  options?: { colabOnly: boolean }
) {
  if (running) return;
  running = true;
  toast.loading(copy.loggingOut, { id: toastId, action: undefined });
  try {
    location.assign(await logout(session, options));
    addEventListener('pageshow', reloadWhenRestored);
  } catch {
    running = false;
    toast.error(copy.logoutFailed, {
      id: toastId,
      duration: Number.POSITIVE_INFINITY,
      action: {
        label: copy.retry,
        onClick: (event) => {
          // Keeps the message open, so it can show the next state.
          event.preventDefault();
          void logoutAndLeave(session, copy, { colabOnly: true });
        },
      },
    });
  }
}
