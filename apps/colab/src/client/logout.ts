import { logoutCurrentWebAccountWithInternalApi } from '@tuturuuu/internal-api/auth';
import { colabRequest } from '@tuturuuu/internal-api/colab';
import type { Identity } from '@tuturuuu/multiplayer';

const centralUrl = 'https://tuturuuu.com';
const centralTimeLimitMs = 10_000;

/**
 * Ends the session and returns the next page. Only an answer without an
 * account means a guest: with no answer at all, the person may be signed in.
 */
export async function logout(
  session: { identity: Identity | null } | undefined
): Promise<string> {
  const guest = session !== undefined && !session.identity?.email;
  // Colab's own session ends last: until the central one has ended, any Colab
  // request would start a new one. The limit keeps a slow service from blocking.
  if (!guest)
    await logoutCurrentWebAccountWithInternalApi({
      baseUrl: centralUrl,
      signal: AbortSignal.timeout(centralTimeLimitMs),
    }).catch(() => null);
  await colabRequest('/logout', {});
  return guest ? '/' : `${centralUrl}/logout?from=Colab`;
}
