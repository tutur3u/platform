import { readBearerToken } from '@tuturuuu/supabase/app-session-credentials';
import {
  getSupabaseAuthCookieUrls,
  getSupabaseAuthStorageKey,
  isSessionRenewalDue,
} from '@tuturuuu/supabase/next/common';
import type { NextRequest } from 'next/server';

/** Read opaque credentials only. No decoded claim is trusted here; each token
 * is verified by the provider or our app-token verifier before policy lookup. */
export function accountAssuranceCredentials(request: NextRequest): string[] {
  const bearer = readBearerToken(request.headers);
  const tokens = new Set<string>();
  if (bearer && /^(?:eyJ|ttr_app_)/.test(bearer)) tokens.add(bearer);
  for (const name of ['tuturuuu_web_app_session', 'tuturuuu_app_session']) {
    const token = request.cookies.get(name)?.value;
    if (token?.startsWith('ttr_app_')) tokens.add(token);
  }
  for (const { access_token: token } of storedProviderSessions(request))
    if (typeof token === 'string') tokens.add(token);
  return [...tokens];
}

type StoredProviderSession = {
  access_token?: unknown;
  expires_at?: unknown;
  refresh_token?: unknown;
};

/** The sessions stored in this request's provider cookies, unverified. */
function storedProviderSessions(request: NextRequest): StoredProviderSession[] {
  const sessions: StoredProviderSession[] = [];
  // Browser auth uses this project key even when the server URL is internal.
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!url) return sessions;
  for (const cookieUrl of getSupabaseAuthCookieUrls(url)) {
    const key = getSupabaseAuthStorageKey(cookieUrl);
    let raw = request.cookies.get(key)?.value;
    if (!raw) {
      const chunks: string[] = [];
      for (let index = 0; request.cookies.has(`${key}.${index}`); index += 1) {
        chunks.push(request.cookies.get(`${key}.${index}`)!.value);
      }
      raw = chunks.join('');
    }
    if (raw) {
      try {
        const decoded = raw.startsWith('base64-')
          ? Buffer.from(raw.slice(7), 'base64url').toString('utf8')
          : raw;
        const session: unknown = JSON.parse(decoded);
        if (session && typeof session === 'object') sessions.push(session);
      } catch {
        // Existing authentication/malformed-cookie guards reject these cookies.
      }
    }
  }
  return sessions;
}

/**
 * Whether the access tokens in this request's provider cookies are the ones
 * its handler will use.
 *
 * - `renewal-due`: a client would still renew the session, so the token read
 *   here says nothing about it. The proxy renews first; this is left when that
 *   failed or did not run.
 * - `unusable`: a stored session without an access token or a readable end.
 */
export function providerCookieState(
  request: NextRequest
): 'settled' | 'renewal-due' | 'unusable' {
  const sessions = storedProviderSessions(request);
  if (sessions.some((session) => isSessionRenewalDue(session)))
    return 'renewal-due';
  const usable = sessions.every(
    ({ access_token: token, expires_at: end }) =>
      typeof token === 'string' &&
      token !== '' &&
      (end === undefined || Number.isFinite(end))
  );
  return usable ? 'settled' : 'unusable';
}

/** Provider-first proxies must remove superseded app credentials from the
 * forwarded request, not merely ignore them during policy enforcement. */
export function discardAppCookiesForVerifiedProvider(request: NextRequest) {
  for (const name of [
    'tuturuuu_app_session',
    'tuturuuu_web_app_session',
    'tuturuuu_app_session_refresh',
    'tuturuuu_web_app_session_refresh',
  ])
    request.cookies.delete(name);
}
