import type { TypedSupabaseClient } from '@tuturuuu/supabase';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import {
  resolveClientIp,
  UNKNOWN_CLIENT_IP,
} from '@tuturuuu/utils/abuse-protection/client-ip';
import { hasRequiredProxyIpBlock } from '@tuturuuu/utils/abuse-protection/edge';
import { networkSubject } from '@tuturuuu/utils/network-subject';

export function meetEventClientIp(headers: Headers) {
  const ip = resolveClientIp(headers);
  return ip === UNKNOWN_CLIENT_IP ? undefined : ip;
}

/**
 * The block state of a client network: `blocked` when an IP or proxy block is
 * active (or there is no IP), `unavailable` when a block store could not be
 * read and no block was found, else `allowed`. A known block wins over a
 * failed read.
 */
export type MeetEventNetworkState = 'allowed' | 'blocked' | 'unavailable';

async function subjectState(
  admin: TypedSupabaseClient,
  subject: string
): Promise<MeetEventNetworkState> {
  const [proxy, persisted] = await Promise.allSettled([
    hasRequiredProxyIpBlock(subject),
    admin.rpc('get_active_ip_block', { p_ip_address: subject }),
  ]);
  const proxyBlocked = proxy.status === 'fulfilled' ? proxy.value : null;
  const rows =
    persisted.status === 'fulfilled' &&
    !persisted.value.error &&
    Array.isArray(persisted.value.data)
      ? persisted.value.data
      : null;
  if (proxyBlocked || (rows && rows.length > 0)) return 'blocked';
  return proxyBlocked === null || rows === null ? 'unavailable' : 'allowed';
}

export async function meetEventNetworkState(
  ip: string | undefined
): Promise<MeetEventNetworkState> {
  if (!ip) return 'blocked';
  try {
    const admin = await createAdminClient({ noCookie: true });
    const subjects = [...new Set([ip, networkSubject(ip)])];
    const states = await Promise.all(
      subjects.map((subject) => subjectState(admin, subject))
    );
    if (states.includes('blocked')) return 'blocked';
    return states.includes('unavailable') ? 'unavailable' : 'allowed';
  } catch {
    return 'unavailable';
  }
}

/** Whether a network may proceed; a failed block read refuses it. */
export async function meetEventNetworkAllowed(ip: string | undefined) {
  return (await meetEventNetworkState(ip)) === 'allowed';
}
