import {
  normalizeWorkspaceId as defaultNormalizeWorkspaceId,
  verifyWorkspaceMembershipType,
} from '@tuturuuu/utils/workspace-helper';

type MindWorkspaceSupabase = Parameters<
  typeof verifyWorkspaceMembershipType
>[0]['supabase'];

export type MindWorkspaceAccessSuccess = {
  ok: true;
  normalizedWsId: string;
};

export type MindWorkspaceAccessFailure = {
  ok: false;
  status: 422 | 403 | 500;
  error: string;
};

export type MindWorkspaceAccessResult =
  | MindWorkspaceAccessSuccess
  | MindWorkspaceAccessFailure;

export async function verifyMindWorkspaceAccess({
  normalizeWorkspaceId,
  supabase,
  userId,
  wsId,
}: {
  normalizeWorkspaceId?: (
    wsId: string,
    supabase: MindWorkspaceSupabase
  ) => Promise<string>;
  supabase: MindWorkspaceSupabase;
  userId: string;
  wsId: string;
}): Promise<MindWorkspaceAccessResult> {
  const normalize =
    normalizeWorkspaceId ??
    ((id: string, client: MindWorkspaceSupabase) =>
      defaultNormalizeWorkspaceId(id, client));

  let normalizedWsId: string;
  try {
    normalizedWsId = await normalize(wsId, supabase);
  } catch {
    return {
      error: 'Invalid workspace identifier',
      ok: false,
      status: 422,
    };
  }

  const membership = await verifyWorkspaceMembershipType({
    requiredType: 'MEMBER',
    supabase,
    userId,
    wsId: normalizedWsId,
  });

  if (membership.error === 'membership_lookup_failed') {
    return {
      error: 'Internal error verifying workspace access',
      ok: false,
      status: 500,
    };
  }

  if (!membership.ok) {
    return {
      error: 'Workspace access denied',
      ok: false,
      status: 403,
    };
  }

  return { normalizedWsId, ok: true };
}
