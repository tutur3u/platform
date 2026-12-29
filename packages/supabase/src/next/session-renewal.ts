/** `EXPIRY_MARGIN_MS` in auth-js: a client renews a session this long before it ends. */
const CLIENT_MARGIN_MS = 90_000;
/** How long a handler may work with the session that the proxy checked. */
const HANDLER_MS = 240_000;
/** The check runs after the renewal, so a session may not become due between. */
const CHECK_MS = 60_000;

type StoredSession = { expires_at?: unknown; refresh_token?: unknown };

function timeLeft(session: StoredSession | null | undefined, now: number) {
  // Without a refresh token there is nothing to renew: every client keeps
  // using the access token it reads. A mounted app's cookie is like that.
  if (!session?.refresh_token || !session.expires_at)
    return Number.POSITIVE_INFINITY;
  return Number(session.expires_at) * 1000 - now;
}

/**
 * Whether a client could still renew this stored session while the request
 * runs. The proxy then has not seen the session that the handler would use.
 */
export function isSessionRenewalDue(
  session: StoredSession | null | undefined,
  now = Date.now()
) {
  return timeLeft(session, now) < CLIENT_MARGIN_MS + HANDLER_MS;
}

/**
 * Whether to renew this stored session by request, before any client would do
 * so by itself. A client that opens it later in the request then reuses it.
 */
export function shouldRenewSessionEarly(
  session: StoredSession | null | undefined,
  now = Date.now()
) {
  const left = timeLeft(session, now);
  return (
    left >= CLIENT_MARGIN_MS && left < CLIENT_MARGIN_MS + HANDLER_MS + CHECK_MS
  );
}
