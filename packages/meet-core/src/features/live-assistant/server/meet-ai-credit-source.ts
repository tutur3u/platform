import 'server-only';
import type { MeetAiCreditSource } from '@tuturuuu/internal-api/meet-ai-settings';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import {
  getPermissions,
  verifyWorkspaceMembershipType,
} from '@tuturuuu/utils/workspace-helper';
import { MeetCallAccessError } from '../../call/lib/call-access';
import { readMiraWorkspaceOwnerId } from './mira-attestation';

type SourceAuthority = {
  personalWorkspace: (userId: string) => Promise<string | null>;
  canAdministerCredits: (userId: string, wsId: string) => Promise<boolean>;
};

export function creditSourceUnavailable() {
  return new MeetCallAccessError(
    403,
    'The selected Meet AI credit source is unavailable',
    'credit_source_revoked'
  );
}

export async function authorizeMeetAiCreditSource(
  source: MeetAiCreditSource,
  authorizerId: string,
  hostingWorkspaceId: string,
  authority: SourceAuthority
): Promise<string> {
  if (source.kind === 'host_workspace' || source.kind === 'workspace_key')
    return hostingWorkspaceId;
  if (source.kind === 'personal') {
    const personal = await authority.personalWorkspace(authorizerId);
    if (!personal) throw creditSourceUnavailable();
    return personal;
  }
  if (!(await authority.canAdministerCredits(authorizerId, source.workspaceId)))
    throw creditSourceUnavailable();
  return source.workspaceId;
}

export const meetAiSourceAuthority: SourceAuthority = {
  async personalWorkspace(userId) {
    const db = await createAdminClient({ noCookie: true });
    const { data, error } = await db
      .from('workspaces')
      .select('id, deleted')
      .eq('personal', true)
      .eq('creator_id', userId)
      .maybeSingle();
    if (error) throw new Error('Personal credit source lookup failed');
    return data && data.deleted !== true ? data.id : null;
  },
  async canAdministerCredits(userId, wsId) {
    const db = await createAdminClient({ noCookie: true });
    const { data, error } = await db
      .from('workspaces')
      .select('creator_id, deleted')
      .eq('id', wsId)
      .eq('personal', false)
      .maybeSingle();
    if (error) throw new Error('Credit source workspace lookup failed');
    if (!data?.creator_id || data.deleted === true) return false;
    if (data.creator_id === userId) return true;
    const permissions = await getPermissions({
      wsId,
      user: { id: userId, email: null },
    });
    return Boolean(
      permissions?.membershipType === 'MEMBER' &&
      permissions.containsPermission('admin') &&
      permissions.containsPermission('manage_workspace_billing')
    );
  },
};

export async function requireMeetWorkspaceOwner(
  meeting: { ws_id: string; workspaces: { personal: boolean } | null },
  viewerId: string
) {
  if (
    meeting.workspaces?.personal &&
    (await readMiraWorkspaceOwnerId(meeting.ws_id)) !== viewerId
  )
    throw new MeetCallAccessError(403, 'Workspace access denied');
}

export async function canAuthorizeRoomAiSettings(
  meeting: { creator_id: string; ws_id: string },
  userId: string
) {
  if ((await readMiraWorkspaceOwnerId(meeting.ws_id)) === userId) return true;
  if (meeting.creator_id !== userId) return false;
  const db = await createAdminClient({ noCookie: true });
  const membership = await verifyWorkspaceMembershipType({
    wsId: meeting.ws_id,
    userId,
    supabase: db,
    requiredType: 'MEMBER',
  });
  return membership.ok && membership.membershipType === 'MEMBER';
}

/** Discover alternate payers using the same permission as selecting one. */
export async function listMeetAiCreditWorkspaces(
  userId: string,
  hostingWorkspaceId: string
) {
  const db = await createAdminClient({ noCookie: true });
  const [memberships, owned] = await Promise.all([
    db
      .from('workspace_members')
      .select('ws_id')
      .eq('user_id', userId)
      .eq('type', 'MEMBER')
      .order('ws_id'),
    db
      .from('workspaces')
      .select('id, name')
      .eq('creator_id', userId)
      .eq('personal', false)
      .or('deleted.is.null,deleted.eq.false'),
  ]);
  if (memberships.error || owned.error)
    throw new Error('Meet AI credit source lookup failed');
  const existing = new Map(
    owned.data
      .filter(({ id }) => id !== hostingWorkspaceId)
      .map((workspace) => [workspace.id, workspace])
  );
  const memberIds = memberships.data
    .map(({ ws_id }) => ws_id)
    .filter((id) => id !== hostingWorkspaceId && !existing.has(id));
  for (let offset = 0; offset < memberIds.length; offset += 20) {
    const candidates = memberIds.slice(offset, offset + 20);
    const { data, error } = await db
      .from('workspaces')
      .select('id, name')
      .in('id', candidates)
      .eq('personal', false)
      .or('deleted.is.null,deleted.eq.false');
    if (error) throw new Error('Meet AI credit source lookup failed');
    for (let index = 0; index < data.length; index += 4) {
      const possible = data.slice(index, index + 4);
      const allowed = await Promise.all(
        possible.map((workspace) =>
          meetAiSourceAuthority.canAdministerCredits(userId, workspace.id)
        )
      );
      for (const [pos, workspace] of possible.entries()) {
        if (allowed[pos]) existing.set(workspace.id, workspace);
      }
    }
  }
  return [...existing.values()]
    .map(({ id, name }) => ({
      id,
      name: name ?? 'Workspace',
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
