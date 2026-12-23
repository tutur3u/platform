import { logoutCurrentWebAccountWithInternalApi } from '@tuturuuu/internal-api/auth';
import { colabRequest } from '@tuturuuu/internal-api/colab';
import type { Identity } from '@tuturuuu/multiplayer';
import { toast } from '@tuturuuu/ui/sonner';

const centralUrl = 'https://tuturuuu.com';
const centralTimeLimitMs = 10_000;

type Session = { identity: Identity | null } | undefined;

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
  // request would start a new one. The limit keeps a slow service from blocking.
  if (!guest && !colabOnly)
    await logoutCurrentWebAccountWithInternalApi({
      baseUrl: centralUrl,
      signal: AbortSignal.timeout(centralTimeLimitMs),
    }).catch(() => null);
  await colabRequest('/logout', {});
  return guest ? '/' : `${centralUrl}/logout?from=Colab`;
}

/**
 * Logs out and opens the next page, or says that it failed and offers another
 * try. The other try leaves the central service alone: it moves on to the next
 * stored account after each log out, so asking again would end that one too.
 */
export async function logoutAndLeave(
  session: Session,
  copy: { logoutFailed: string; retry: string },
  options?: { colabOnly: boolean }
) {
  try {
    location.assign(await logout(session, options));
  } catch {
    toast.error(copy.logoutFailed, {
      duration: Number.POSITIVE_INFINITY,
      action: {
        label: copy.retry,
        onClick: () => void logoutAndLeave(session, copy, { colabOnly: true }),
      },
    });
  }
}
