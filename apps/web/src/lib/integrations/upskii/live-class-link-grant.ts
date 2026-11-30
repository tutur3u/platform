import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { canVerifiedAccountHostMeeting } from '@tuturuuu/utils/meet-hosting';
import { auditLinkEvent } from './link-service';
import { liveClassStore } from './live-class-store';

/**
 * `granted`: the link now carries the live-class Meet consent. `unavailable`:
 * the account cannot host Meet, so nothing was written. `error`: the consent
 * store or account lookup failed; the link itself stands either way.
 */
export type LiveClassLinkGrant = 'granted' | 'unavailable' | 'error';

/**
 * Records the live-class Meet consent approved on the same sign-in
 * confirmation that created the link. The caller has already verified the
 * one-time link bearer and the link access gate; this adds the hosting
 * entitlement check the standalone permission page applies.
 */
export async function grantLiveClassOnLink(
  admin: TypedSupabaseClient,
  { linkId, userId }: { linkId: string; userId: string }
): Promise<LiveClassLinkGrant> {
  try {
    const { data, error } = await admin.auth.admin.getUserById(userId);
    if (error || !data.user) throw new Error('Could not load the account');
    if (!(await canVerifiedAccountHostMeeting(userId, data.user)))
      return 'unavailable';
    await liveClassStore(admin).setGrant(linkId, true);
  } catch (error) {
    console.error('[upskii-link] Meet consent on link failed', {
      error: error instanceof Error ? error.message : String(error),
      linkId,
      userId,
    });
    return 'error';
  }
  auditLinkEvent('meet-consent-granted', { linkId, userId });
  return 'granted';
}
