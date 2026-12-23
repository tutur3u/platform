/**
 * Who the app proxy verified for one incoming request, and the exact
 * credentials it verified them by. It lives on the server for that request
 * only and is never a header or a cookie, so a browser cannot supply one.
 */
export interface VerifiedPageSession {
  userId: string;
  /** The provider's session id, never a value derived from a token's times. */
  sessionId: string;
  /** Assurance level and second-step proof. */
  assurance: readonly unknown[];
  /** The `Authorization` the proxy issued, or `null` when it issued none. */
  authorization: string | null;
  /** The login cookie as read and, when the proxy renewed it, as forwarded. */
  login: { name: string; values: readonly string[] };
}

/** Key of the verified session among a bridge request's server-side values. */
export const VERIFIED_PAGE_SESSION = Symbol.for(
  'tuturuuu.start-bridge.verified-page-session'
);

// The proxy and the page renderer can be bundled separately. Each copy of this
// module must find the same registry.
const REGISTRY = Symbol.for('tuturuuu.verified-page-sessions');
type Registry = WeakMap<object, VerifiedPageSession>;

function registry(): Registry {
  const anchor = globalThis as { [REGISTRY]?: Registry };
  return (anchor[REGISTRY] ??= new WeakMap());
}

/** Only call once every sign-in and second-step check of a request passed. */
export function noteVerifiedPageSession(
  request: object,
  session: VerifiedPageSession
) {
  registry().set(request, session);
}

export function peekVerifiedPageSession(
  request: object
): VerifiedPageSession | undefined {
  return registry().get(request);
}

export function decodeCookiePart(value: string) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** The `Cookie` header as decoded names and raw values, in header order. */
export function cookieEntries(header: string | null): [string, string][] {
  return (header ?? '').split(';').flatMap((part): [string, string][] => {
    const entry = part.trim();
    if (!entry) return [];
    const equal = entry.indexOf('=');
    return equal < 0
      ? [[decodeCookiePart(entry), '']]
      : [
          [
            decodeCookiePart(entry.slice(0, equal).trim()),
            entry.slice(equal + 1),
          ],
        ];
  });
}

/** Whether a cookie is the named login cookie or one of its pieces. */
export function isLoginCookiePiece(cookie: string, login: string) {
  return (
    cookie === login ||
    (cookie.startsWith(`${login}.`) &&
      /^\d+$/u.test(cookie.slice(login.length + 1)))
  );
}

/**
 * The whole login cookie joined from its pieces. A renewal can change their
 * number and leave empty ones, which count as absent. `null` when there is no
 * login cookie, or when a repeated or mixed one could be read two ways.
 */
export function readLoginCookie(header: string | null, login: string) {
  const pieces = new Map<string, string>();
  for (const [name, value] of cookieEntries(header)) {
    if (!isLoginCookiePiece(name, login)) continue;
    if (pieces.has(name)) return null;
    pieces.set(name, decodeCookiePart(value));
  }
  const whole = pieces.get(login);
  pieces.delete(login);
  const filled = [...pieces].filter(([, value]) => value);
  if (whole) return filled.length ? null : whole;
  return (
    filled
      .map(([name, value]) => [Number(name.slice(login.length + 1)), value])
      .sort(([a], [b]) => Number(a) - Number(b))
      .map(([, value]) => value)
      .join('') || null
  );
}
