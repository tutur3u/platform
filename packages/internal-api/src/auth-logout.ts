import type {
  BrowserSessionLogoutResponse,
  WebAccountMutationResponse,
} from './auth';
import { getInternalApiClient, type InternalApiClientOptions } from './client';

export async function logoutAllWebAccountsWithInternalApi(
  options?: InternalApiClientOptions
) {
  const client = getInternalApiClient(options);
  const response = await client.fetch('/api/v1/auth/accounts/logout-all', {
    cache: 'no-store',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    method: 'POST',
  });
  const result = (await response
    .json()
    .catch(() => null)) as WebAccountMutationResponse | null;
  if (!response.ok || result?.success !== true)
    throw new Error('Incomplete logout');
  return result;
}

export function logoutBrowserSessionWithInternalApi(
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<BrowserSessionLogoutResponse>(
    '/api/auth/logout',
    {
      cache: 'no-store',
      credentials: 'include',
      headers: { Accept: 'application/json' },
      method: 'POST',
    }
  );
}

export function logoutSatelliteAppWithInternalApi(
  options: InternalApiClientOptions & { baseUrl: string }
) {
  return logoutBrowserSessionWithInternalApi(options);
}

type BrowserAuth = {
  signOut: (options: {
    scope: 'local' | 'others';
  }) => Promise<{ error: unknown }>;
};

/**
 * Signs this browser out from a page that holds a Supabase browser client.
 *
 * The server goes first. Only it can record the session as ended, which keeps
 * a renewed session cookie that arrives late from signing the user back in.
 * The page then clears its own client, also when an earlier step failed. The
 * result carries the first failure, so a sign-out that did not reach every
 * device or the server never reads as complete.
 */
export async function signOutBrowserSession(
  auth: BrowserAuth,
  { everywhere = false }: { everywhere?: boolean } = {}
) {
  const errors: unknown[] = [];
  const attempt = async (step: () => Promise<{ error?: unknown } | object>) => {
    try {
      const result = await step();
      if ('error' in result && result.error) errors.push(result.error);
    } catch (error) {
      errors.push(error);
    }
  };
  if (everywhere) await attempt(() => auth.signOut({ scope: 'others' }));
  await attempt(() => logoutBrowserSessionWithInternalApi());
  await attempt(() => auth.signOut({ scope: 'local' }));
  return { error: errors[0] ?? null };
}
