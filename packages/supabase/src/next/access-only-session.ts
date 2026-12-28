import {
  encodeAccessOnlySession,
  isSupabaseAuthCookieNameForUrls,
  readStoredSupabaseSession,
} from './auth-cookie-sanitizer';
import { getSupabaseAuthCookieUrls, getSupabaseAuthStorageKey } from './common';

type CookieLike = { name: string; value: string };

/**
 * These request cookies with a session that can be used but not renewed, or
 * `null` when there is no refresh token to leave out.
 */
export function toAccessOnlyCookies(
  cookies: CookieLike[],
  supabaseUrl: string
): CookieLike[] | null {
  const urls = getSupabaseAuthCookieUrls(supabaseUrl);
  const session = readStoredSupabaseSession(cookies, urls);
  if (!session?.refresh_token) return null;
  return [
    ...cookies.filter(
      ({ name }) => !isSupabaseAuthCookieNameForUrls(name, urls)
    ),
    {
      name: getSupabaseAuthStorageKey(urls[0] ?? supabaseUrl),
      value: encodeAccessOnlySession(session),
    },
  ];
}
