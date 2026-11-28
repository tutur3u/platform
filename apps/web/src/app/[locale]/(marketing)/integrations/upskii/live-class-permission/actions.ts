'use server';

import { resolveAuthenticatedSessionUser } from '@tuturuuu/supabase/next/auth-session-user';
import {
  createAdminClient,
  createClient,
} from '@tuturuuu/supabase/next/server';
import { canVerifiedAccountHostMeeting } from '@tuturuuu/utils/meet-hosting';
import { canUserLinkUpskii } from '@/lib/integrations/upskii/access';
import {
  auditLinkEvent,
  isLinkId,
} from '@/lib/integrations/upskii/link-service';
import { createExternalAccountLinkStore } from '@/lib/integrations/upskii/link-store';
import { liveClassStore } from '@/lib/integrations/upskii/live-class-store';

/**
 * `updated`: the grant now matches `granted`. `stale`: the session, link or
 * hosting entitlement no longer matches what the page showed, so the page
 * should re-render. `error`: the consent store failed; nothing changed.
 */
export type LiveClassPermissionResult =
  | { status: 'updated'; granted: boolean }
  | { status: 'stale' }
  | { status: 'error' };

/**
 * Grants or revokes Upskii's live-class Meet consent for the caller's active
 * link. Takes plain values, never FormData: the multipart body a form action
 * sends trips the edge WAF's OWASP anomaly score and is blocked before it
 * reaches the app. Every input is re-checked against the session here.
 */
export async function setUpskiiLiveClassPermission(
  expectedLinkId: unknown,
  granted: unknown
): Promise<LiveClassPermissionResult> {
  if (
    typeof expectedLinkId !== 'string' ||
    !isLinkId(expectedLinkId) ||
    typeof granted !== 'boolean'
  )
    return { status: 'stale' };

  const { user } = await resolveAuthenticatedSessionUser(await createClient());
  if (!user) return { status: 'stale' };

  const admin = await createAdminClient({ noCookie: true });
  const link = await createExternalAccountLinkStore(admin).findActiveByUser(
    user.id
  );
  if (!link || link.id !== expectedLinkId) return { status: 'stale' };
  if (
    granted &&
    (!(await canUserLinkUpskii(admin, user.id, {
      upskiiEmail: link.external_email,
    })) ||
      !(await canVerifiedAccountHostMeeting(user.id, user)))
  )
    return { status: 'stale' };

  try {
    await liveClassStore(admin).setGrant(link.id, granted);
  } catch (error) {
    console.error('[upskii-link] Meet consent update failed', {
      error: error instanceof Error ? error.message : String(error),
      linkId: link.id,
      userId: user.id,
    });
    return { status: 'error' };
  }
  auditLinkEvent(granted ? 'meet-consent-granted' : 'meet-consent-revoked', {
    linkId: link.id,
    userId: user.id,
  });
  return { status: 'updated', granted };
}
