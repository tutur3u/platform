import { logoutCurrentWebAccountWithInternalApi } from '@tuturuuu/internal-api/auth';
import { colabRequest } from '@tuturuuu/internal-api/colab';
import type { Identity } from '@tuturuuu/multiplayer';

const centralUrl = 'https://tuturuuu.com';

/**
 * Ends the session and returns the next page. Only an answer without an
 * account means a guest: with no answer at all, the person may be signed in.
 */
export async function logout(
  session: { identity: Identity | null } | undefined
): Promise<string> {
  const guest = session !== undefined && !session.identity?.email;
  if (!guest)
    await logoutCurrentWebAccountWithInternalApi({ baseUrl: centralUrl }).catch(
      () => null
    );
  await colabRequest('/logout', {});
  return guest ? '/' : `${centralUrl}/logout?from=Colab`;
}
