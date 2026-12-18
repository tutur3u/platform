import type { AppName } from '@tuturuuu/utils/internal-domains';
import type { NextRequest } from 'next/server';
import { shouldPreserveSupabaseAuthCookie } from '../app-session';
import { withAppLogoutFence } from './logout-fence';
import { verifySharedProviderSession } from './mounted-shared-session';
import {
  copySetCookieHeaders,
  createNextResponseWithRequestHeaders,
  getSetCookieHeaders,
} from './response-cookies';
import type { AppSessionRefreshState } from './signed-refresh';

/**
 * The verified provider session for an `/api` request an app forwards to Web
 * from its own host. Web accepts the provider session cookies on every user
 * route, while an app-session bearer only on routes that list that app's
 * audience, so the forwarded request carries the verified provider session
 * and nothing else: no `Authorization` and no cookie other than the
 * configured provider session (and its chunks). A refused, absent or
 * signed-out session is returned unchanged for the caller to refuse.
 */
export async function resolveOwnHostApiSession(
  req: NextRequest,
  options: { now?: Date; targetApp: AppName | string }
): Promise<AppSessionRefreshState> {
  const session = await withAppLogoutFence(req, () =>
    verifySharedProviderSession(req, {
      now: options.now ?? new Date(),
      targetApp: options.targetApp,
    })
  );
  if (!session.ok) return session;

  const requestHeaders = providerSessionOnlyHeaders(
    req,
    session.requestHeaders ?? req.headers
  );
  const response = createNextResponseWithRequestHeaders(requestHeaders);
  copySetCookieHeaders(getSetCookieHeaders(session.response.headers), response);
  return { ...session, requestHeaders, response };
}

/** `headers` without `Authorization` and with only provider session cookies. */
export function providerSessionOnlyHeaders(req: NextRequest, headers: Headers) {
  const forwarded = new Headers(headers);
  forwarded.delete('authorization');
  const kept = (forwarded.get('cookie') ?? '')
    .split(';')
    .map((part) => part.trim())
    .filter((part) => {
      const separator = part.indexOf('=');
      return (
        separator > 0 &&
        separator < part.length - 1 &&
        shouldPreserveSupabaseAuthCookie(req, part.slice(0, separator).trim())
      );
    });
  if (kept.length) forwarded.set('cookie', kept.join('; '));
  else forwarded.delete('cookie');
  return forwarded;
}
