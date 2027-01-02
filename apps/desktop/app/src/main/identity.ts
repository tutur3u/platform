/**
 * Who the window is signed in as. Compared only, never logged. `app-use.ts`
 * stores a one-way mark of the person.
 */
export type Identity = { person: string; session: string };

export type CookieLike = { name: string; value: string; domain?: string };

const AUTH_COOKIE = /^sb-[a-z0-9]+-auth-token(?:\.(\d+))?$/;

export function isAuthCookie({ name, domain }: Omit<CookieLike, 'value'>) {
  return (
    AUTH_COOKIE.test(name) &&
    (domain === undefined || /^\.?tuturuuu\.com$/.test(domain))
  );
}

/**
 * Reads the person and session ids from the sign-in cookie. This decides which
 * pages to close; the server alone decides what a page may show. Returns null
 * when signed out and undefined when the cookie cannot be read.
 */
export function identityOf(
  cookies: readonly CookieLike[]
): Identity | null | undefined {
  const claims = claimsOf(cookies);
  if (!claims) return claims;
  if (typeof claims.sub !== 'string' || !claims.sub) return undefined;
  if (typeof claims.session_id !== 'string' || !claims.session_id)
    return undefined;
  return {
    person: claims.sub,
    session: `${claims.session_id}/${claims.aal ?? ''}`,
  };
}

/** The address of a sign-in, to show to the person in front of it. */
export function emailOf(cookies: readonly CookieLike[]): string | null {
  const email = claimsOf(cookies)?.email;
  return typeof email === 'string' && /^[^@\s]+@[^@\s]+$/u.test(email)
    ? email.slice(0, 254)
    : null;
}

/** For how long the sign-in still holds without being renewed. */
export function signInLastsMs(
  cookies: readonly CookieLike[],
  now = Date.now()
): number {
  const ends = claimsOf(cookies)?.exp;
  return typeof ends === 'number' ? Math.max(0, ends * 1000 - now) : 0;
}

/** When the sign-in ends, or NaN if the cookie does not say so in a way that can be trusted. */
export function signInEndsAt(cookies: readonly CookieLike[]): number {
  const ends = claimsOf(cookies)?.exp;
  const at = typeof ends === 'number' ? Math.floor(ends * 1000) : Number.NaN;
  return Number.isSafeInteger(at) ? at : Number.NaN;
}

/**
 * The token itself, for a request that must go without cookies. Only if it is
 * this person's and lasts longer than `lastsMs`. Never keep, log or show it.
 */
export function tokenOf(
  cookies: readonly CookieLike[],
  person: string,
  lastsMs: number,
  now = Date.now()
): string | null {
  if (identityOf(cookies)?.person !== person) return null;
  if (signInLastsMs(cookies, now) <= lastsMs) return null;
  return signInOf(cookies)?.token ?? null;
}

/** Null when signed out and undefined when the cookie cannot be read. */
function claimsOf(
  cookies: readonly CookieLike[]
): Record<string, unknown> | null | undefined {
  const signIn = signInOf(cookies);
  return signIn && signIn.claims;
}

function signInOf(
  cookies: readonly CookieLike[]
): { token: string; claims: Record<string, unknown> } | null | undefined {
  const parts = cookies
    .filter(isAuthCookie)
    .map(({ name, value }) => ({
      index: Number(AUTH_COOKIE.exec(name)?.[1] ?? 0),
      value,
    }))
    .sort((a, b) => a.index - b.index);
  if (parts.length === 0) return null;
  try {
    const joined = decodeURIComponent(parts.map(({ value }) => value).join(''));
    const json = joined.startsWith('base64-')
      ? Buffer.from(joined.slice('base64-'.length), 'base64url').toString()
      : joined;
    const { access_token: given } = JSON.parse(json);
    const token = String(given);
    const claims: unknown = JSON.parse(
      Buffer.from(token.split('.')[1] ?? '', 'base64url').toString()
    );
    return typeof claims === 'object' && claims !== null
      ? { token, claims: { ...claims } }
      : undefined;
  } catch {
    return undefined;
  }
}

export function sameIdentity(
  a: Identity | null | undefined,
  b: Identity | null | undefined
): boolean {
  return Boolean(a && b && a.person === b.person && a.session === b.session);
}
