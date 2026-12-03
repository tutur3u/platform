import 'server-only';
import type { MeetingWorkspaceTier } from '@tuturuuu/internal-api';
import { MEET_LIVE_ASSESSMENT_ENABLED } from '@tuturuuu/realtime/meet';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { isVerifiedMeetCreator } from '@tuturuuu/utils/meet-duration';
import { isMiraPaidTier } from '../../live-assistant/mira-entitlement';

/**
 * Takes the workspace link from an authorized meeting record. The database
 * resolver includes workspace plan grants and uses the same tier as billing.
 */
export async function resolveMeetingWorkspaceTier(
  meeting: {
    ws_id: string;
    creator_id?: string | null;
  },
  options?: {
    includeWorkspaceName?: boolean;
    staffTranscriptionAvailable?: () => Promise<boolean>;
  }
): Promise<{ workspaceId: string; plan: MeetingWorkspaceTier }> {
  const workspaceId = meeting.ws_id;
  const db = await createAdminClient({ noCookie: true });
  const [{ data, error }, workspaceResult, staff] = await Promise.all([
    db.rpc('_resolve_workspace_tier', {
      p_ws_id: workspaceId,
    }),
    options?.includeWorkspaceName
      ? db.from('workspaces').select('name').eq('id', workspaceId).maybeSingle()
      : Promise.resolve(null),
    meeting.creator_id ? isVerifiedMeetCreator(meeting.creator_id, db) : false,
  ]);
  const tier = staff ? 'ENTERPRISE' : data;
  if ((!staff && error) || !tier)
    throw new Error('Meeting workspace tier unavailable');

  const workspaceName =
    workspaceResult && !workspaceResult.error
      ? workspaceResult.data?.name?.trim() || undefined
      : undefined;
  const paid = isMiraPaidTier(tier);
  return {
    workspaceId,
    plan: {
      tier: tier === 'MAX' || tier === 'ULTRA' ? 'PRO' : tier,
      ...(workspaceName ? { workspaceName } : {}),
      features: {
        liveTranscription: staff
          ? ((await options?.staffTranscriptionAvailable?.()) ?? false)
          : paid,
        mira: paid,
        liveAssessments: MEET_LIVE_ASSESSMENT_ENABLED,
      },
    },
  };
}
