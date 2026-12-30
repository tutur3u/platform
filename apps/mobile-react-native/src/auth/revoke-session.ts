import { type Fetch, send } from '../data/request';
import { providerFetch } from './provider-fetch';

/** Nobody waits for the answer, so a stalled request ends early. */
const LIMIT_MS = 5_000;

/** Ends the one session an access token belongs to. */
export type RevokeSession = (accessToken: string) => Promise<unknown>;

/**
 * The request of this device's own sign-out, for a session the app does not
 * keep. It goes around the auth client, whose storage and state belong to the
 * session that is open.
 */
export function revokeSession(
  authUrl: string,
  apiKey: string,
  fetcher: Fetch,
  limitMs = LIMIT_MS
): RevokeSession {
  const guarded = providerFetch(authUrl, fetcher);
  return (accessToken) =>
    send(
      guarded,
      `${authUrl}/logout?scope=local`,
      {
        method: 'POST',
        headers: { apikey: apiKey, Authorization: `Bearer ${accessToken}` },
      },
      limitMs
    );
}
