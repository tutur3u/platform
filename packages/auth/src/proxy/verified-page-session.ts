import {
  cookieEntries,
  noteVerifiedPageSession,
  readLoginCookie,
} from '@tuturuuu/utils/verified-page-session';
import type { MfaSessionProof } from '@tuturuuu/utils/required-mfa-policy';
import type { NextRequest } from 'next/server';
import { isSupabaseAuthCookieName } from '../app-session';

type LoginCookie = { name: string; value: string };

/** The request's one login cookie; `null` when there is none or several. */
export function readRequestLogin(req: NextRequest): LoginCookie | null {
  const header = req.headers.get('cookie');
  const names = new Set(
    cookieEntries(header)
      .filter(([name, value]) => value && isSupabaseAuthCookieName(name))
      .map(([name]) => name.replace(/\.\d+$/u, ''))
  );
  const [name] = names;
  if (!name || names.size > 1) return null;
  const value = readLoginCookie(header, name);
  return value ? { name, value } : null;
}

/**
 * Notes the session this request was verified by, so a page can tell a new
 * credential of the same session from a new session. `received` is the login
 * cookie read before the provider could renew it. Call it last, once nothing
 * can refuse the session any more. Without one plain login cookie and a real
 * session id there is nothing to note.
 */
export function noteVerifiedLogin(
  req: NextRequest,
  received: LoginCookie | null,
  claims: unknown,
  issued: { authorization?: string; mfa?: MfaSessionProof } = {}
) {
  const { aal, session_id, sub } = (claims ?? {}) as Record<string, unknown>;
  const forwarded = readRequestLogin(req);
  if (
    typeof sub !== 'string' ||
    !sub ||
    typeof session_id !== 'string' ||
    !session_id ||
    !received ||
    received.name !== forwarded?.name
  )
    return;
  const { mfa } = issued;
  noteVerifiedPageSession(req, {
    assurance: [
      aal ?? null,
      mfa
        ? [
            mfa.sessionId,
            mfa.verifiedAt,
            mfa.factorId ?? null,
            mfa.verificationSessionId ?? null,
            mfa.primaryVerifiedAt ?? null,
          ]
        : null,
    ],
    authorization: issued.authorization ?? null,
    login: {
      name: forwarded.name,
      values: [received.value, forwarded.value],
    },
    sessionId: session_id,
    userId: sub,
  });
}
