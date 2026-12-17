import type { CookieOptions } from '@supabase/ssr';

/**
 * Session ids that ended in this browser through sign-out or an account
 * switch.
 *
 * A response can renew the session cookie long after the request started. If
 * the user signs out or switches account meanwhile, that late cookie replaces
 * the newer state. Servers cannot withdraw it, so every reader of the session
 * cookie ignores a session on this list instead. Renewal keeps the session id,
 * which makes the late cookie recognisable whenever it arrives, and a new
 * sign-in always has a new id.
 *
 * The ids are not credentials. The list only adds a reason to refuse a session:
 * sign-out still revokes it at the provider, and a missing or unreadable list
 * leaves the normal checks in charge.
 */
export const ENDED_SESSIONS_COOKIE_NAME = 'tuturuuu_ended_sessions';

/** The browser limit, so the list outlives any session cookie it guards. */
const MAX_AGE_SECONDS = 60 * 60 * 24 * 400;
const MAX_ENTRIES = 20;
/** Longest value `serialize` can produce, rounded up. */
const MAX_LENGTH = 1024;
/** Clock difference between the auth server and the Workers. */
const CLOCK_SKEW_SECONDS = 10;

const SESSION_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const TIME_PATTERN = /^[0-9a-z]{1,8}$/u;

/** `startedAt` comes from the auth server's clock, see `SessionIdentity`. */
type EndedSession = { id: string; startedAt: number };
export type EndedSessions = {
  /** Newest first. */
  entries: EndedSession[];
  /**
   * When the list is full, the sign-in time of its oldest entry becomes a
   * cutoff: that session and every session that started earlier count as
   * ended. Dropping an entry therefore signs out more, never less. A new
   * sign-in starts later on the same clock, so it works at once.
   */
  cutoff: number;
};
export type SessionIdentity = {
  id: string;
  issuedAt: number | null;
  /** When the user signed in. A renewal changes `issuedAt`, never this. */
  startedAt: number | null;
};

type CookieLike = { name: string; value: string };

function parseTime(value: string | undefined) {
  if (!value || !TIME_PATTERN.test(value)) return null;
  return Number.parseInt(value, 36);
}

/**
 * Reads the list. A list with any part that `serialize` cannot have written,
 * such as a time beyond the clock skew, counts as missing: it ends no session,
 * and the normal checks decide alone.
 */
export function parseEndedSessions(
  value: string | null | undefined,
  now = Math.floor(Date.now() / 1000)
): EndedSessions {
  const missing: EndedSessions = { cutoff: 0, entries: [] };
  if (!value || value.length > MAX_LENGTH) return missing;
  const list: EndedSessions = { cutoff: 0, entries: [] };
  for (const [index, part] of value.split('.').entries()) {
    const [id = '', time, ...rest] = part.split('_');
    const startedAt = parseTime(time);
    if (
      startedAt === null ||
      rest.length ||
      startedAt > now + CLOCK_SKEW_SECONDS
    )
      return missing;
    if (id === 'cutoff' && index === 0) list.cutoff = startedAt;
    else if (SESSION_ID_PATTERN.test(id) && list.entries.length < MAX_ENTRIES)
      list.entries.push({ id, startedAt });
    else return missing;
  }
  return list;
}

export function readEndedSessions(cookies: readonly CookieLike[]) {
  return parseEndedSessions(
    cookies.find((cookie) => cookie.name === ENDED_SESSIONS_COOKIE_NAME)?.value
  );
}

function serialize({ cutoff, entries }: EndedSessions) {
  return [
    ...(cutoff ? [`cutoff_${cutoff.toString(36)}`] : []),
    ...entries.map(({ id, startedAt }) => `${id}_${startedAt.toString(36)}`),
  ].join('.');
}

export type EndedSessionsChange = {
  active?: SessionIdentity | null;
  ended?: SessionIdentity | null;
};

/**
 * The cookie value after `ended` stops and `active` starts being the session
 * of this browser, or `null` when the list does not change.
 */
export function updateEndedSessions(
  current: EndedSessions,
  { active, ended }: EndedSessionsChange,
  now = Math.floor(Date.now() / 1000)
): string | null {
  const entries = current.entries.filter(
    ({ id }) => id !== active?.id && id !== ended?.id
  );
  if (ended && ended.id !== active?.id)
    entries.unshift({
      id: ended.id,
      startedAt: Math.min(
        ended.startedAt ?? ended.issuedAt ?? now,
        now + CLOCK_SKEW_SECONDS
      ),
    });
  let { cutoff } = current;
  for (const { startedAt } of entries.splice(MAX_ENTRIES))
    cutoff = Math.max(cutoff, startedAt);
  const next = serialize({ cutoff, entries });
  return next === serialize(current) ? null : next;
}

export function isEndedSession(
  list: EndedSessions,
  session: SessionIdentity | null
) {
  if (!session) return false;
  if (list.entries.some(({ id }) => id === session.id)) return true;
  if (list.cutoff === 0) return false;
  // The auth server names the sign-in time in every token. A token without one
  // cannot show that it is newer than the cutoff.
  return session.startedAt === null || session.startedAt <= list.cutoff;
}

function isTime(value: unknown): value is number {
  return Number.isSafeInteger(value) && Number(value) > 0;
}

function decodeJson(value: string): unknown {
  const bytes = Uint8Array.from(
    atob(value.replace(/-/gu, '+').replace(/_/gu, '/')),
    (character) => character.charCodeAt(0)
  );
  return JSON.parse(new TextDecoder().decode(bytes));
}

/** The first sign-in step in `amr`; a later one, such as MFA, adds to it. */
function readSignInTime(amr: unknown) {
  if (!Array.isArray(amr)) return null;
  const times = amr
    .map((step: { timestamp?: unknown } | null) => step?.timestamp)
    .filter(isTime);
  return times.length > 0 ? Math.min(...times) : null;
}

export function toSessionIdentity(claims: unknown): SessionIdentity | null {
  if (!claims || typeof claims !== 'object') return null;
  const { amr, iat, session_id: id } = claims as Record<string, unknown>;
  if (typeof id !== 'string' || !SESSION_ID_PATTERN.test(id)) return null;
  return {
    id,
    issuedAt: isTime(iat) ? iat : null,
    startedAt: readSignInTime(amr),
  };
}

/**
 * The session named inside the access token. The token is not verified here:
 * the caller drops the cookie when this session ended, and otherwise passes
 * the same token on to the signature check.
 */
export function readAccessTokenSession(
  accessToken: unknown
): SessionIdentity | null {
  if (typeof accessToken !== 'string') return null;
  try {
    return toSessionIdentity(decodeJson(accessToken.split('.')[1] ?? ''));
  } catch {
    return null;
  }
}

/** The session in a combined (unchunked) `@supabase/ssr` cookie value. */
export function readCookieValueSession(
  value: string | null | undefined
): SessionIdentity | null {
  if (!value) return null;
  try {
    const session = value.startsWith('base64-')
      ? decodeJson(value.slice('base64-'.length))
      : JSON.parse(value);
    return readAccessTokenSession(
      (session as { access_token?: unknown } | null)?.access_token
    );
  } catch {
    return null;
  }
}

/** Scoped like the session cookie, and never readable or writable by script. */
export function endedSessionsCookieOptions(
  sessionCookieOptions: Pick<CookieOptions, 'domain' | 'path' | 'secure'>
): CookieOptions {
  return {
    ...(sessionCookieOptions.domain
      ? { domain: sessionCookieOptions.domain }
      : {}),
    httpOnly: true,
    maxAge: MAX_AGE_SECONDS,
    path: sessionCookieOptions.path ?? '/',
    sameSite: 'lax',
    secure: sessionCookieOptions.secure ?? true,
  };
}

type SessionAuth = {
  setSession?: (...args: never[]) => Promise<{
    data: { session: { access_token: string } | null };
    error: unknown;
  }>;
  signOut?: (options?: {
    scope?: 'global' | 'local' | 'others';
  }) => Promise<{ error: unknown }>;
};

/**
 * Makes a server client's `signOut` record the session it ended, and its
 * `setSession` take the installed session off the list. Signing out only other
 * devices keeps this browser's session, so it records nothing.
 *
 * The session is recorded whatever the provider answers. A failed call can
 * still clear the browser's cookie while the session stays valid, and a renewal
 * that answers late would then sign the visitor back in.
 */
export function recordEndedSessions(
  auth: SessionAuth | undefined,
  jar: {
    currentSession: () => SessionIdentity | null;
    update: (change: EndedSessionsChange) => void;
  }
) {
  const signOut = auth?.signOut?.bind(auth);
  if (auth && signOut)
    auth.signOut = async (options) => {
      const ended = jar.currentSession();
      try {
        return await signOut(options);
      } finally {
        if (options?.scope !== 'others') jar.update({ ended });
      }
    };
  const setSession = auth?.setSession?.bind(auth);
  if (auth && setSession)
    auth.setSession = async (...args) => {
      const result = await setSession(...args);
      const active = readAccessTokenSession(
        result?.data?.session?.access_token
      );
      if (!result?.error && active) jar.update({ active });
      return result;
    };
}
