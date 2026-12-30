import type { SupabaseClient } from '@supabase/supabase-js';
import { readStoredSupabaseSession } from './auth-cookie-sanitizer';

/** The cookie that names this browser's saved accounts, with its older name. */
const DEVICE_COOKIE_NAMES = [
  '__Host-tuturuuu_web_account_device',
  'tuturuuu_web_account_device',
];
const DEVICE_ID =
  /^v1\.([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\./u;

/** The request that found the ended session waits for this answer. */
const TIME_LIMIT_MS = 1000;

type CookieLike = { name: string; value: string };
type AdminClient = Pick<SupabaseClient, 'schema'>;

/**
 * Whether this browser has moved on from the account in these cookies to
 * another saved one. An account switch records the new account before it ends
 * the old session, so an ended session never comes first.
 *
 * The device id is not checked against its secret, because the answer only
 * decides whether a browser keeps its own ended cookie. Without an answer the
 * cookie goes, as it does for a browser without saved accounts.
 */
export async function hasMovedToAnotherAccount(
  cookies: CookieLike[],
  authCookieUrls: string | string[],
  createAdmin: () => AdminClient | PromiseLike<AdminClient>
) {
  try {
    const user = readStoredSupabaseSession(cookies, authCookieUrls)?.user;
    const userId = (user as { id?: unknown } | undefined)?.id;
    const deviceIds = cookies.flatMap(({ name, value }) =>
      DEVICE_COOKIE_NAMES.includes(name)
        ? (DEVICE_ID.exec(value)?.[1] ?? [])
        : []
    );
    if (typeof userId !== 'string' || deviceIds.length === 0) return false;
    const { data, error } = await (
      await createAdmin()
    )
      .schema('private')
      .from('web_account_devices')
      .select('active_user_id')
      .in('id', deviceIds)
      .is('revoked_at', null)
      .abortSignal(AbortSignal.timeout(TIME_LIMIT_MS));
    if (error || !data?.length) return false;
    return data.every(
      ({ active_user_id: active }) => active !== null && active !== userId
    );
  } catch {
    return false;
  }
}
