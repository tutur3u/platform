import 'server-only';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { isVerifiedTuturuuuStaffSession } from '@tuturuuu/utils/email/staff-session';
import { miraAttestationFromRow } from '../demo-admission';
import type { MiraWorkspaceAttestation } from '../participant-consent';
import type { MiraAcceptorChecks } from '../workspace-acceptor';

/** Current admin and staff lookups, read with the service role. */
export function serverMiraAcceptorChecks(
  workspaceId: string
): MiraAcceptorChecks {
  return {
    // Admin counts only for a current member: default workspace
    // permissions alone never keep an account that left eligible.
    isWorkspaceAdmin: async (userId) => {
      const db = await createAdminClient({ noCookie: true });
      const member = await db
        .from('workspace_members')
        .select('user_id')
        .eq('ws_id', workspaceId)
        .eq('user_id', userId)
        .maybeSingle();
      if (member.error)
        throw new Error('Mira acceptor membership lookup failed');
      if (!member.data) return false;
      const { data, error } = await db.rpc('has_workspace_permission', {
        p_ws_id: workspaceId,
        p_user_id: userId,
        p_permission: 'admin',
      });
      if (error) throw new Error('Mira acceptor role lookup failed');
      return data === true;
    },
    isVerifiedStaff: async (userId) => {
      const db = await createAdminClient({ noCookie: true });
      const { data, error } = await db.auth.admin.getUserById(userId);
      if (error || data.user?.id !== userId) return false;
      return isVerifiedTuturuuuStaffSession(data.user);
    },
  };
}

/** Authoritative 18+ audience attestation, read with the service role. */
export async function readMiraAdultAttestation(
  workspaceId: string
): Promise<MiraWorkspaceAttestation | null> {
  const db = await createAdminClient({ noCookie: true });
  const { data, error } = await db
    .schema('private')
    .from('workspace_mira_audience_attestations')
    .select('ws_id, audience, attested_by, attested_at, terms_version')
    .eq('ws_id', workspaceId)
    .maybeSingle();
  if (error) throw new Error('Mira attestation lookup failed');
  return miraAttestationFromRow(data, workspaceId);
}

/**
 * The current owner (creator) of a non-deleted workspace, read with the service
 * role. Only a declaration this owner recorded counts as the 18+ attestation.
 */
export async function readMiraWorkspaceOwnerId(
  workspaceId: string
): Promise<string | null> {
  const db = await createAdminClient({ noCookie: true });
  const { data, error } = await db
    .from('workspaces')
    .select('creator_id, deleted')
    .eq('id', workspaceId)
    .maybeSingle();
  if (error) throw new Error('Mira workspace owner lookup failed');
  return data?.deleted !== true ? (data?.creator_id ?? null) : null;
}
