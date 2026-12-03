import 'server-only';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import type { WorkspaceProductTier } from '@tuturuuu/types';
import { isVerifiedTuturuuuStaffSession } from './email/staff-session';
import { workspaceTierRank } from './feature-tier-policy';

export const STAFF_MEETING_DURATION_SECONDS = 7 * 24 * 3600;

export async function isVerifiedMeetCreator(
  creatorId: string,
  db?: Pick<TypedSupabaseClient, 'auth'>
) {
  try {
    const admin = db ?? (await createAdminClient({ noCookie: true }));
    const { data, error } = await admin.auth.admin.getUserById(creatorId);
    return (
      !error &&
      data.user?.id === creatorId &&
      isVerifiedTuturuuuStaffSession(data.user, { requireAzureTenant: true })
    );
  } catch {
    return false;
  }
}

export class MeetDurationError extends Error {
  readonly status = 503;
}

export function meetingDurationSeconds(tier: string) {
  return (
    (tier === 'PLUS'
      ? 10
      : workspaceTierRank(tier) >= workspaceTierRank('PRO')
        ? 24
        : 2) * 3600
  );
}

/** Entitlements belong to the host's personal account, never the joining guest. */
export async function getHostMeetingTier(
  hostId: string
): Promise<WorkspaceProductTier> {
  const db = await createAdminClient({ noCookie: true });
  const { data, error } = await db
    .from('workspaces')
    .select('id')
    .eq('creator_id', hostId)
    .eq('personal', true)
    .or('deleted.is.null,deleted.eq.false')
    .maybeSingle();
  if (error) throw new MeetDurationError('Meeting entitlement lookup failed');
  if (!data) return 'FREE';
  const { data: tier, error: tierError } = await db.rpc(
    '_resolve_workspace_tier',
    { p_ws_id: data.id }
  );
  if (tierError || !tier)
    throw new MeetDurationError('Meeting entitlement lookup failed');
  return tier;
}

export async function getHostMeetingDurationSeconds(
  hostId: string,
  app: 'meet' | 'parley' = 'meet'
) {
  if (app === 'meet' && (await isVerifiedMeetCreator(hostId))) {
    return STAFF_MEETING_DURATION_SECONDS;
  }
  return meetingDurationSeconds(await getHostMeetingTier(hostId));
}
