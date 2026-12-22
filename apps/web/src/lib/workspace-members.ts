import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import type { User } from '@tuturuuu/types/primitives/User';
import { resolveUserDisplayName } from '@tuturuuu/utils/name-helper';
import {
  readAllMatching,
  readAllPages,
  readWorkspaceMemberRows,
} from './workspace-member-rows';

export interface WorkspaceMemberRole {
  id: string;
  name: string;
  permissions: Array<{ permission: string; enabled: boolean }>;
}

export interface WorkspaceDefaultPermission {
  permission: string;
  enabled: boolean;
}

export type EnhancedWorkspaceMember = User & {
  direct_board_guest?: boolean;
  guest_access_type?: 'task_board';
  guest_board_count?: number;
  guest_board_names?: string[];
  guest_highest_permission?: 'view' | 'edit' | null;
  is_creator: boolean;
  roles: WorkspaceMemberRole[];
  default_permissions: WorkspaceDefaultPermission[];
  workspace_member_type?: string | null;
  workspace_user_id?: string | null;
  workspace_profile_display_name?: string | null;
};

interface GetWorkspaceMembersOptions {
  supabase: TypedSupabaseClient;
  sbAdmin: TypedSupabaseClient;
  wsId: string;
  status?: string | null;
}

interface WorkspaceRoleMembershipRow {
  user_id: string;
  workspace_roles: {
    id: string;
    name: string;
    workspace_role_permissions: WorkspaceDefaultPermission[] | null;
  };
}

interface WorkspaceUserLinkRow {
  platform_user_id: string;
  virtual_user_id: string;
  workspace_users: {
    id: string;
    display_name: string | null;
    full_name: string | null;
    email: string | null;
  } | null;
}

interface WorkspaceProfileRow {
  id: string;
  display_name: string | null;
  full_name: string | null;
  email: string | null;
}

interface BoardShareRow {
  created_at?: string | null;
  id: string;
  permission?: 'view' | 'edit' | null;
  shared_with_email?: string | null;
  shared_with_user_id?: string | null;
  users?: {
    avatar_url?: string | null;
    display_name?: string | null;
    handle?: string | null;
    id?: string | null;
  } | null;
  workspace_boards?: { id?: string | null; name?: string | null } | null;
}

const normalizeEmail = (email: string | null | undefined) =>
  email?.trim().toLowerCase() || null;

export const resolveWorkspaceMemberDisplayName = ({
  workspaceDisplayName,
  workspaceFullName,
  userDisplayName,
}: {
  workspaceDisplayName?: string | null;
  workspaceFullName?: string | null;
  userDisplayName?: string | null;
}) =>
  resolveUserDisplayName({
    display_name: workspaceDisplayName,
    full_name: workspaceFullName,
  }) ||
  resolveUserDisplayName({ display_name: userDisplayName }) ||
  null;

export async function getWorkspaceMembers({
  supabase,
  sbAdmin,
  wsId,
  status,
}: GetWorkspaceMembersOptions): Promise<EnhancedWorkspaceMember[]> {
  const { data: secretData, error: secretError } = await sbAdmin
    .from('workspace_secrets')
    .select('name')
    .eq('ws_id', wsId)
    .in('name', ['HIDE_MEMBER_EMAIL', 'HIDE_MEMBER_NAME'])
    .eq('value', 'true');

  if (secretError) throw secretError;

  const data = await readWorkspaceMemberRows({ status, supabase, wsId });

  const { data: workspaceData, error: workspaceError } = await supabase
    .from('workspaces')
    .select('creator_id')
    .eq('id', wsId)
    .single();

  if (workspaceError) throw workspaceError;

  const memberUserIds = [
    ...new Set(
      data.filter((member) => member.id).map((member) => member.id as string)
    ),
  ];

  const userIds = [
    ...new Set(
      data
        .filter((member) => !member.pending && member.id)
        .map((member) => member.id as string)
    ),
  ];

  const roleMembershipsData = (await readAllMatching(
    userIds,
    (chunk, from, to) =>
      supabase
        .from('workspace_role_members')
        .select(
          'user_id, workspace_roles!inner(id, name, ws_id, workspace_role_permissions(permission, enabled))'
        )
        .eq('workspace_roles.ws_id', wsId)
        .eq('workspace_roles.workspace_role_permissions.ws_id', wsId)
        .in('user_id', chunk)
        .order('user_id')
        .order('role_id')
        .range(from, to)
  )) as WorkspaceRoleMembershipRow[];

  const { data: defaultPermissionsData, error: defaultPermissionsError } =
    await supabase
      .from('workspace_default_permissions')
      .select('permission, enabled')
      .eq('ws_id', wsId)
      .eq('member_type', 'MEMBER')
      .eq('enabled', true);

  if (defaultPermissionsError) throw defaultPermissionsError;

  const privateEmailRows = await readAllMatching(
    memberUserIds,
    (chunk, from, to) =>
      sbAdmin
        .from('user_private_details')
        .select('user_id, email')
        .in('user_id', chunk)
        .order('user_id')
        .range(from, to)
  );
  const privateEmailByUserId = new Map<string, string | null>();
  for (const row of privateEmailRows) {
    privateEmailByUserId.set(row.user_id, normalizeEmail(row.email));
  }

  const linkRows = (await readAllMatching(memberUserIds, (chunk, from, to) =>
    sbAdmin
      .from('workspace_user_linked_users')
      .select(
        'platform_user_id, virtual_user_id, workspace_users!virtual_user_id(id, display_name, full_name, email)'
      )
      .eq('ws_id', wsId)
      .in('platform_user_id', chunk)
      .order('platform_user_id')
      .range(from, to)
  )) as WorkspaceUserLinkRow[];
  const profileByUserId = new Map<string, WorkspaceProfileRow>();
  for (const row of linkRows) {
    if (row.workspace_users) {
      profileByUserId.set(row.platform_user_id, row.workspace_users);
    }
  }

  const profileLookupEmails = [
    ...new Set<string>(
      data
        .map((member) =>
          normalizeEmail(
            member.email ??
              (member.id ? privateEmailByUserId.get(member.id) : null)
          )
        )
        .filter((email): email is string => !!email)
    ),
  ];
  // `profileLookupEmails` are already in lower case.
  const profileRows: WorkspaceProfileRow[] = await readAllMatching(
    profileLookupEmails,
    (chunk, from, to) =>
      sbAdmin
        .from('workspace_users')
        .select('id, display_name, full_name, email')
        .eq('ws_id', wsId)
        .in('email', chunk)
        .order('id')
        .range(from, to)
  );
  const profilesByNormalizedEmail = new Map<string, WorkspaceProfileRow[]>();
  for (const profile of profileRows) {
    const normalizedEmail = normalizeEmail(profile.email);
    if (!normalizedEmail) continue;

    const profiles = profilesByNormalizedEmail.get(normalizedEmail) ?? [];
    profiles.push(profile);
    profilesByNormalizedEmail.set(normalizedEmail, profiles);
  }

  const profileByEmail = new Map<string, WorkspaceProfileRow>();
  for (const [email, profiles] of profilesByNormalizedEmail.entries()) {
    if (profiles.length === 1 && profiles[0]) {
      profileByEmail.set(email, profiles[0]);
    }
  }

  const roleMap = new Map<string, WorkspaceMemberRole[]>();
  for (const membership of roleMembershipsData) {
    const roles = roleMap.get(membership.user_id) ?? [];
    roles.push({
      id: membership.workspace_roles.id,
      name: membership.workspace_roles.name,
      permissions: membership.workspace_roles.workspace_role_permissions ?? [],
    });
    roleMap.set(membership.user_id, roles);
  }

  const hiddenSecrets = new Set(
    (secretData ?? []).map((secret) => secret.name)
  );
  const defaultPermissions = defaultPermissionsData ?? [];

  const members = data.map(({ email, type, ...rest }) => {
    const normalizedEmail = normalizeEmail(
      email ?? (rest.id ? privateEmailByUserId.get(rest.id) : null)
    );
    const workspaceProfile =
      (rest.id ? profileByUserId.get(rest.id) : null) ??
      (normalizedEmail ? profileByEmail.get(normalizedEmail) : null) ??
      null;
    const workspaceProfileDisplayName = workspaceProfile?.display_name ?? null;
    const displayName = resolveWorkspaceMemberDisplayName({
      workspaceDisplayName: workspaceProfileDisplayName,
      workspaceFullName: workspaceProfile?.full_name ?? null,
      userDisplayName: rest.display_name,
    });

    return {
      ...rest,
      pending: rest.pending ?? undefined,
      workspace_member_type: type,
      display_name: hiddenSecrets.has('HIDE_MEMBER_NAME') ? null : displayName,
      email: hiddenSecrets.has('HIDE_MEMBER_EMAIL') ? null : email,
      is_creator: workspaceData.creator_id === rest.id,
      roles: rest.id ? (roleMap.get(rest.id) ?? []) : [],
      default_permissions: defaultPermissions,
      workspace_user_id: workspaceProfile?.id ?? null,
      workspace_profile_display_name: hiddenSecrets.has('HIDE_MEMBER_NAME')
        ? null
        : workspaceProfileDisplayName,
    };
  });

  if (status === 'joined') {
    return members;
  }

  const boardShareRows = await readAllPages<BoardShareRow>((from, to) =>
    (sbAdmin as any)
      .from('task_board_shares')
      .select(
        'id, shared_with_user_id, shared_with_email, permission, created_at, workspace_boards!inner(id, name, ws_id), users:shared_with_user_id(id, display_name, handle, avatar_url)'
      )
      .eq('workspace_boards.ws_id', wsId)
      .order('created_at', { ascending: false })
      .order('id')
      .range(from, to)
  );

  const memberEmails = new Set(
    members
      .map((member) => normalizeEmail(member.email))
      .filter((email): email is string => !!email)
  );
  const memberIds = new Set(
    members.map((member) => member.id).filter((id): id is string => !!id)
  );
  const directGuestsByRecipient = new Map<
    string,
    EnhancedWorkspaceMember & {
      first_created_at?: string | null;
    }
  >();

  for (const row of boardShareRows) {
    const email = normalizeEmail(row.shared_with_email);
    const userId = row.shared_with_user_id ?? row.users?.id ?? null;

    if (
      (userId && memberIds.has(userId)) ||
      (email && memberEmails.has(email))
    ) {
      continue;
    }

    if (status === 'invited' && userId) {
      continue;
    }

    const recipientKey = userId ? `user:${userId}` : `email:${email}`;
    if (!recipientKey || recipientKey === 'email:null') continue;

    const previous = directGuestsByRecipient.get(recipientKey);
    const boardName = row.workspace_boards?.name ?? 'Untitled board';
    const nextBoardNames = [
      ...new Set([...(previous?.guest_board_names ?? []), boardName]),
    ];
    const highestPermission =
      previous?.guest_highest_permission === 'edit' || row.permission === 'edit'
        ? 'edit'
        : 'view';

    directGuestsByRecipient.set(recipientKey, {
      id: userId ?? `board-guest:${email}`,
      user_id: userId ?? undefined,
      handle: row.users?.handle ?? null,
      email: hiddenSecrets.has('HIDE_MEMBER_EMAIL') ? null : email,
      display_name: hiddenSecrets.has('HIDE_MEMBER_NAME')
        ? null
        : resolveUserDisplayName(
            {
              display_name: row.users?.display_name,
              email,
              handle: row.users?.handle,
            },
            { fallback: 'Board guest' }
          ),
      avatar_url: row.users?.avatar_url ?? null,
      pending: !userId,
      created_at: previous?.created_at ?? row.created_at ?? null,
      workspace_member_type: 'GUEST',
      direct_board_guest: true,
      guest_access_type: 'task_board',
      guest_board_count: nextBoardNames.length,
      guest_board_names: nextBoardNames,
      guest_highest_permission: highestPermission,
      is_creator: false,
      roles: [],
      default_permissions: [],
      workspace_user_id: null,
      workspace_profile_display_name: null,
      first_created_at: previous?.first_created_at ?? row.created_at ?? null,
    } as EnhancedWorkspaceMember & { first_created_at?: string | null });
  }

  return [
    ...members,
    ...[...directGuestsByRecipient.values()].map(
      ({ first_created_at: _, ...guest }) => guest
    ),
  ];
}
