import 'server-only';

import {
  createAdminClient,
  createClient,
} from '@tuturuuu/supabase/next/server';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import type { InternalApiWorkspaceSummary } from '@tuturuuu/types';
import { searchIntent } from '@tuturuuu/utils/search';
import { getWorkspaceTierMap } from '@tuturuuu/utils/workspace-tier';

const WORKSPACE_SUMMARY_UNAUTHORIZED = 'WORKSPACE_SUMMARY_UNAUTHORIZED';
const DEFAULT_WORKSPACE_SEARCH_LIMIT = 50;
const MAX_WORKSPACE_SEARCH_LIMIT = 100;

type GuestWorkspace = {
  avatar_url?: string | null;
  creator_id?: string | null;
  deleted?: boolean | null;
  id?: string | null;
  logo_url?: string | null;
  name?: string | null;
  personal?: boolean | null;
};

type TaskBoardGuestPermission = 'view' | 'edit';

function normalizeTaskBoardShareEmail(email: string | null | undefined) {
  const normalized = email?.trim().toLowerCase();
  return normalized || null;
}

function strongestTaskBoardGuestPermission(
  permissions: Array<TaskBoardGuestPermission | null | undefined>
): TaskBoardGuestPermission | null {
  if (permissions.includes('edit')) return 'edit';
  if (permissions.includes('view')) return 'view';
  return null;
}

function normalizeWorkspaceSearchLimit(limit: number | undefined) {
  if (!Number.isFinite(limit)) return undefined;

  return Math.min(
    MAX_WORKSPACE_SEARCH_LIMIT,
    Math.max(1, Math.trunc(limit as number))
  );
}

function workspaceSummarySearchCandidate(
  workspace: InternalApiWorkspaceSummary
) {
  const accessType = workspace.access_type ?? null;

  return {
    aliases: [
      workspace.id,
      workspace.personal ? 'personal' : '',
      accessType === 'guest' ? 'guest' : '',
      workspace.guest_landing_path ?? '',
    ].filter(Boolean),
    keywords: [
      workspace.personal ? 'personal' : '',
      accessType === 'guest' ? 'guest' : '',
      workspace.created_by_me ? 'created by me' : '',
    ].filter(Boolean),
    summary: workspace,
    subtitle: workspace.id,
    title: workspace.name || workspace.id,
  };
}

function applyWorkspaceSummarySearch(
  summaries: InternalApiWorkspaceSummary[],
  {
    limit,
    query,
  }: {
    limit?: number;
    query?: string;
  }
) {
  const normalizedLimit = normalizeWorkspaceSearchLimit(limit);
  const trimmedQuery = query?.trim() ?? '';

  if (trimmedQuery) {
    const exactWorkspace = summaries.find(
      ({ id }) => id === trimmedQuery.toLowerCase()
    );
    if (exactWorkspace) return [exactWorkspace];

    return searchIntent(
      summaries.map(workspaceSummarySearchCandidate),
      trimmedQuery,
      {
        limit: normalizedLimit ?? DEFAULT_WORKSPACE_SEARCH_LIMIT,
      }
    ).map((result) => result.item.summary);
  }

  if (normalizedLimit) {
    return summaries.slice(0, normalizedLimit);
  }

  return summaries;
}

export async function fetchWorkspaceSummaries({
  limit,
  query,
  requireAuth = false,
  request,
  supabase: providedSupabase,
  userId: providedUserId,
}: {
  limit?: number;
  query?: string;
  requireAuth?: boolean;
  request?: Pick<Request, 'headers'>;
  supabase?: TypedSupabaseClient;
  userId?: string;
} = {}): Promise<InternalApiWorkspaceSummary[]> {
  const supabase =
    providedSupabase ??
    ((await (request
      ? createClient(request)
      : createClient())) as TypedSupabaseClient);
  const userId =
    providedUserId ?? (await supabase.auth.getUser()).data.user?.id ?? null;

  if (!userId) {
    if (requireAuth) {
      throw new Error(WORKSPACE_SUMMARY_UNAUTHORIZED);
    }
    return [];
  }

  const sbAdmin = await createAdminClient();
  const { data: workspaces, error } = await sbAdmin
    .from('workspaces')
    .select(
      'id, name, personal, avatar_url, logo_url, created_at, creator_id, deleted, workspace_members!inner(user_id)'
    )
    .eq('workspace_members.user_id', userId);

  if (error) return [];

  // Resolve the display label and avatar for personal workspaces using the current user's profile
  const [publicProfileRes, privateDetailsRes] = await Promise.all([
    supabase
      .from('users')
      .select('display_name, handle, avatar_url')
      .eq('id', userId)
      .maybeSingle(),
    supabase
      .from('user_private_details')
      .select('email')
      .eq('user_id', userId)
      .maybeSingle(),
  ]);

  const publicProfile = publicProfileRes?.data as
    | {
        display_name: string | null;
        handle: string | null;
        avatar_url: string | null;
      }
    | null
    | undefined;
  const privateDetails = privateDetailsRes?.data as
    | { email: string | null }
    | null
    | undefined;

  const displayLabel: string | undefined =
    publicProfile?.display_name ||
    publicProfile?.handle ||
    privateDetails?.email ||
    undefined;

  const userAvatarUrl = publicProfile?.avatar_url || null;
  const memberWorkspaceIds = new Set(
    workspaces.map((workspace) => workspace.id)
  );

  const guestWorkspaceById = new Map<
    string,
    InternalApiWorkspaceSummary & {
      guestBoardIds: Set<string>;
    }
  >();
  const guestShareRows: Array<{
    board_id?: string | null;
    permission?: 'view' | 'edit' | null;
    workspace_boards?: {
      id?: string | null;
      ws_id?: string | null;
      workspaces?: GuestWorkspace | GuestWorkspace[] | null;
    } | null;
  }> = [];
  const guestShareSelect = `
    board_id,
    permission,
    workspace_boards!inner (
      id,
      ws_id,
      deleted_at,
      workspaces!inner (
        id,
        name,
        personal,
        avatar_url,
        logo_url,
        creator_id,
        deleted
      )
    )
  `;

  const userShareResult = await (sbAdmin as any)
    .from('task_board_shares')
    .select(guestShareSelect)
    .eq('shared_with_user_id', userId)
    .is('workspace_boards.deleted_at', null);
  if (!userShareResult.error) {
    guestShareRows.push(
      ...((userShareResult.data ?? []) as typeof guestShareRows)
    );
  }

  const normalizedEmail = normalizeTaskBoardShareEmail(privateDetails?.email);
  if (normalizedEmail) {
    const emailShareResult = await (sbAdmin as any)
      .from('task_board_shares')
      .select(guestShareSelect)
      .eq('shared_with_email', normalizedEmail)
      .is('workspace_boards.deleted_at', null);
    if (!emailShareResult.error) {
      guestShareRows.push(
        ...((emailShareResult.data ?? []) as typeof guestShareRows)
      );
    }
  }

  for (const share of guestShareRows) {
    const board = share.workspace_boards;
    const workspace = Array.isArray(board?.workspaces)
      ? board?.workspaces[0]
      : board?.workspaces;
    const workspaceId = workspace?.id ?? board?.ws_id ?? null;
    const boardId = share.board_id ?? board?.id ?? null;

    if (
      !workspaceId ||
      !boardId ||
      !share.permission ||
      memberWorkspaceIds.has(workspaceId)
    ) {
      continue;
    }

    const existing = guestWorkspaceById.get(workspaceId);
    const guestBoardIds = existing?.guestBoardIds ?? new Set<string>();
    guestBoardIds.add(boardId);

    guestWorkspaceById.set(workspaceId, {
      id: workspaceId,
      ...(workspace?.deleted ? { deleted: true } : {}),
      name: workspace?.name || (workspace?.personal ? 'Personal' : 'Untitled'),
      personal: workspace?.personal ?? false,
      avatar_url: workspace?.avatar_url || null,
      logo_url: workspace?.logo_url || null,
      created_by_me: workspace?.creator_id === userId,
      tier: null,
      access_type: 'guest',
      guest_products: ['tasks'],
      guest_board_count: guestBoardIds.size,
      guest_highest_permission: strongestTaskBoardGuestPermission([
        existing?.guest_highest_permission,
        share.permission,
      ]),
      guest_landing_path:
        guestBoardIds.size === 1
          ? `/tasks/boards/${[...guestBoardIds][0]}`
          : '/tasks/boards',
      guestBoardIds,
    });
  }

  // For personal workspaces, override the name and avatar with the user's data
  const memberSummaries = workspaces.map((ws) => {
    return {
      id: ws.id,
      ...(ws.deleted ? { deleted: true } : {}),
      name: ws.personal ? displayLabel || ws.name || 'Personal' : ws.name,
      personal: ws.personal,
      avatar_url: ws.personal ? userAvatarUrl || ws.avatar_url : ws.avatar_url,
      logo_url: ws.logo_url,
      created_at: ws.created_at,
      created_by_me: ws.creator_id === userId,
      tier: null,
      access_type: 'member' as const,
    };
  });

  const summaries = [
    ...memberSummaries,
    ...[...guestWorkspaceById.values()].map(
      ({ guestBoardIds: _, ...workspace }) => workspace
    ),
  ];

  const visibleSummaries = applyWorkspaceSummarySearch(summaries, {
    limit,
    query,
  });
  const tiers = await getWorkspaceTierMap(
    sbAdmin,
    visibleSummaries
      .filter((workspace) => workspace.access_type === 'member')
      .map((workspace) => workspace.id)
  );

  return visibleSummaries.map((workspace) => ({
    ...workspace,
    tier: tiers.get(workspace.id) ?? null,
  }));
}

export async function fetchWorkspaces() {
  return fetchWorkspaceSummaries();
}
