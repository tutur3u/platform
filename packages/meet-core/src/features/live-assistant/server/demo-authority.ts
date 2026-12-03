import 'server-only';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { isVerifiedTuturuuuStaffSession } from '@tuturuuu/utils/email/staff-session';
import { canVerifiedAccountHostMeeting } from '@tuturuuu/utils/meet-hosting';
import { verifyWorkspaceMembershipType } from '@tuturuuu/utils/workspace-helper';
import {
  passesMeetAiOperatorControls,
  meetAiGateEnv,
} from '../../meeting-ai/server/workspace-gate';
import {
  meetWorkspaceFundsMira,
  miraDemoAdmission,
  originalWorkspaceCreatorId,
} from '../demo-admission';
import { readStoredMeetAiWorkspaceOptIn } from './workspace-acceptance';

export { readMiraAdultAttestation } from './mira-attestation';

type FundingCreator = NonNullable<
  Parameters<typeof meetWorkspaceFundsMira>[0]['creator']
> & { id: string };

/**
 * Server adapter for `meetWorkspaceFundsMira`: the workspace's resolved tier
 * (plan grants included) and its creator's current Auth record. A failed
 * lookup funds nothing, so Mira falls back to the account rule.
 */
async function readMeetWorkspaceFunding(
  workspaceId: string,
  creatorId: string | null,
  actor: FundingCreator
) {
  const db = await createAdminClient({ noCookie: true });
  const readCreator = async () => {
    const { data: transfers, error } = await db
      .from('workspace_ownership_transfers')
      .select('previous_creator_id')
      .eq('ws_id', workspaceId)
      .order('created_at', { ascending: true })
      .limit(1);
    const originalId = originalWorkspaceCreatorId(
      creatorId,
      error ? undefined : (transfers ?? undefined)
    );
    if (!originalId) return null;
    if (originalId === actor.id) return actor;
    const { data, error: authError } =
      await db.auth.admin.getUserById(originalId);
    return authError || data.user?.id !== originalId ? null : data.user;
  };
  const [tier, creator] = await Promise.all([
    db
      .rpc('_resolve_workspace_tier', { p_ws_id: workspaceId })
      .then(({ data, error }) => (error ? null : data)),
    readCreator(),
  ]).catch(() => [null, null] as const);
  return meetWorkspaceFundsMira({
    workspaceId,
    tier,
    creator: creator ?? undefined,
  });
}

export async function readMiraDemoAuthority(input: {
  accountId: string;
  workspaceId: string;
  meetingId: string;
  admitted: boolean;
  workspaceMember: boolean;
  disabledBinding: unknown;
}) {
  try {
    const db = await createAdminClient({ noCookie: true });
    const [identity, workspace, membership] = await Promise.all([
      db.auth.admin.getUserById(input.accountId),
      db
        .from('workspaces')
        .select('id, personal, creator_id, deleted')
        .eq('id', input.workspaceId)
        .maybeSingle(),
      input.workspaceMember
        ? verifyWorkspaceMembershipType({
            supabase: db,
            userId: input.accountId,
            wsId: input.workspaceId,
          })
        : null,
    ]);
    if (
      identity.error ||
      identity.data.user?.id !== input.accountId ||
      !input.workspaceId
    )
      return { allowed: false as const, reason: 'identity' as const };
    if (
      workspace.error ||
      workspace.data?.id !== input.workspaceId ||
      workspace.data.deleted === true
    )
      return { allowed: false as const, reason: 'workspace' as const };
    if (input.disabledBinding !== 'false' && input.disabledBinding !== '0')
      return { allowed: false as const, reason: 'disabled' as const };
    if (!passesMeetAiOperatorControls(input.workspaceId, await meetAiGateEnv()))
      return { allowed: false as const, reason: 'workspace_disabled' as const };
    const workspaceOwnerId = workspace.data.creator_id;
    const acceptance = await readStoredMeetAiWorkspaceOptIn(
      input.workspaceId,
      async () => workspaceOwnerId
    );
    if (acceptance !== 'accepted')
      return {
        allowed: false as const,
        reason: 'workspace' as const,
        optIn: acceptance,
      };
    const actor = identity.data.user!;
    const workspaceFunded = await readMeetWorkspaceFunding(
      input.workspaceId,
      workspaceOwnerId,
      actor
    );
    // Same rule as Meet hosting, read from current Auth and the account's own
    // Personal subscription. Staff never need the subscription lookup.
    const paidAccount = !isVerifiedTuturuuuStaffSession(actor)
      ? await canVerifiedAccountHostMeeting(input.accountId, actor)
      : false;
    return miraDemoAdmission({
      actor,
      workspaceId: input.workspaceId,
      meetingId: input.meetingId,
      workspaceMember: membership?.ok === true,
      admitted: input.admitted,
      explicitEnable: true,
      disabled: false,
      personalWorkspace: workspace.data.personal === true,
      workspaceOwnerId,
      workspaceAccepted: true,
      paidAccount,
      workspaceFunded,
    });
  } catch {
    return { allowed: false as const, reason: 'identity' as const };
  }
}
