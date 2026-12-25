import { createAdminClient } from '@tuturuuu/supabase/next/server';

/**
 * `live`: the session may renew. `ended`: the account ended its sessions after
 * this one began. `unavailable`: the answer could not be read.
 */
export type AppSessionEndCheck = 'ended' | 'live' | 'unavailable';

type SessionStart = { issuedAt: number; userId: string };

type MayRenewRpc = (
  name: 'app_session_may_renew',
  args: { p_issued_at: string; p_user_id: string }
) => PromiseLike<{ data: unknown; error: unknown }>;

/** Longer than any normal answer, and short enough to answer the caller. */
export const APP_SESSION_END_TIMEOUT_MS = 5_000;

/**
 * Asks whether an app or command line session issued at `issuedAt` (seconds,
 * the `iat` of a verified refresh token) may still renew. The database owns
 * the rule, see `private.app_session_may_renew`. A late answer counts as none.
 */
export async function checkAppSessionEnd(
  session: SessionStart
): Promise<AppSessionEndCheck> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<AppSessionEndCheck>((resolve) => {
    timer = setTimeout(
      () => resolve('unavailable'),
      APP_SESSION_END_TIMEOUT_MS
    );
  });
  const check = await Promise.race([readAppSessionEnd(session), late]);
  clearTimeout(timer);
  if (check === 'unavailable') {
    console.warn('The end of app sessions could not be read');
  }
  return check;
}

async function readAppSessionEnd({
  issuedAt,
  userId,
}: SessionStart): Promise<AppSessionEndCheck> {
  try {
    const admin = await createAdminClient({ noCookie: true });
    const db = admin.schema('private') as unknown as { rpc: MayRenewRpc };
    const { data, error } = await db.rpc('app_session_may_renew', {
      p_issued_at: new Date(issuedAt * 1000).toISOString(),
      p_user_id: userId,
    });
    if (error || typeof data !== 'boolean') return 'unavailable';
    return data ? 'live' : 'ended';
  } catch {
    return 'unavailable';
  }
}
