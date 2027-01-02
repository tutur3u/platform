'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { TriangleAlert } from '@tuturuuu/icons';
import type { SupabaseUser } from '@tuturuuu/supabase/next/user';
import type { InternalApiEnhancedWorkspaceMember } from '@tuturuuu/types';
import { Button } from '@tuturuuu/ui/button';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { toast } from '@tuturuuu/ui/sonner';
import { Tabs, TabsContent } from '@tuturuuu/ui/tabs';
import { isWorkspaceFullError } from '@tuturuuu/utils/free-member-limit';
import {
  permissionGroups,
  totalPermissions,
} from '@tuturuuu/utils/permissions';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { SettingItemTab } from '../settings-item-tab';
import { SettingsSection, SettingsSectionMessage } from '../settings-section';
import {
  filterWorkspaceMembers,
  getMemberFilterOptions,
  parseInviteEmails,
  sortMembers,
} from './member-filter-utils';
import { RoleMembersIncompleteError } from './role-member-batches';
import type {
  MemberFiltersState,
  PermissionOption,
  WorkspaceAccessMemberStatus,
  WorkspaceAccessPageProps,
  WorkspaceAccessRole,
  WorkspaceAccessRoleEditorState,
  WorkspaceAccessTab,
} from './types';
import { WorkspaceAccessDefaultRoleCard } from './workspace-access-default-role-card';
import { WorkspaceAccessInviteDialog } from './workspace-access-invite-dialog';
import { getWorkspaceAccessLabels } from './workspace-access-labels';
import { WorkspaceAccessMemberProfileDialog } from './workspace-access-member-profile-dialog';
import { WorkspaceAccessMembers } from './workspace-access-members';
import {
  describeWorkspaceAccessRemovalError,
  getWorkspaceAccessRemovalToastOptions,
} from './workspace-access-removal-error';
import { WorkspaceAccessPageHeader } from './workspace-access-page-header';
import { WorkspaceAccessPeopleFilters } from './workspace-access-people-filters';
import { WorkspaceAccessPlaces } from './workspace-access-places';
import { WorkspaceAccessRoleEditorDialog } from './workspace-access-role-editor-dialog';
import { listAllWorkspaceAccessRoles } from './workspace-access-role-options';
import { WorkspaceAccessRoles } from './workspace-access-roles';
import { WorkspaceAccessTabsToolbar } from './workspace-access-tabs-toolbar';

type InvitationRoleUpdate = {
  email?: null | string;
  roleIds: string[];
  userId?: null | string;
};

export function WorkspaceAccessPage({
  adapter,
  disableInvite = false,
  initialContext,
  initialTab = 'people',
  mode = 'workspace',
  showHeader = true,
}: WorkspaceAccessPageProps) {
  const t = useTranslations() as (
    key: string,
    values?: Record<string, number>
  ) => string;
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<WorkspaceAccessTab>(initialTab);
  const [status, setStatus] = useState<WorkspaceAccessMemberStatus>('all');
  const [search, setSearch] = useState('');
  const [inviteEmails, setInviteEmails] = useState('');
  const [inviteAccessPreset, setInviteAccessPreset] = useState<
    'guest' | 'member' | 'pos_operator'
  >('member');
  const [inviteRoleIds, setInviteRoleIds] = useState<string[]>([]);
  const [confirmDefaultAdminMigration, setConfirmDefaultAdminMigration] =
    useState(false);
  const [inviteDialogOpen, setInviteDialogOpen] = useState(false);
  const [filters, setFilters] = useState<MemberFiltersState>({
    permissionIds: [],
    roleIds: [],
  });
  const [roleEditorState, setRoleEditorState] =
    useState<WorkspaceAccessRoleEditorState | null>(null);
  const [profileMember, setProfileMember] =
    useState<InternalApiEnhancedWorkspaceMember | null>(null);

  const fetchesOwnContext = Boolean(adapter.getContext);
  const contextQuery = useQuery({
    enabled: fetchesOwnContext,
    initialData: initialContext,
    queryFn: async () =>
      adapter.getContext
        ? adapter.getContext(initialContext.workspaceId)
        : initialContext,
    queryKey: ['workspace-access', initialContext.workspaceId, 'context'],
    staleTime: 30_000,
  });
  // Only trust the query when the adapter actually fetches a context. Otherwise
  // `initialData` seeds a *disabled* query, which then serves that first snapshot
  // forever — and callers resolve their permissions asynchronously, so the first
  // snapshot is the one taken before they arrived. That is what left admins
  // looking at a permanently disabled Roles tab: the permission turned true a
  // moment later and this component never saw it.
  const context = fetchesOwnContext
    ? (contextQuery.data ?? initialContext)
    : initialContext;
  const workspaceId = context.workspaceId;
  const canManageMembers = context.canManageMembers;
  const canManageRoles = context.canManageRoles;
  const canAssignInviteRoles = canManageRoles && mode === 'workspace';
  const canInvite = canManageMembers && !disableInvite;
  const permissionUser = useMemo(
    () =>
      context.currentUserEmail
        ? ({ email: context.currentUserEmail } as SupabaseUser)
        : null,
    [context.currentUserEmail]
  );
  const labels = useMemo(() => getWorkspaceAccessLabels(mode, t), [mode, t]);

  const permissionDefinitions = useMemo<PermissionOption[]>(() => {
    const groups = permissionGroups({
      t: t as (key: string) => string,
      user: permissionUser,
      wsId: workspaceId,
    });

    return groups.flatMap((group) =>
      group.permissions.map((permission) => ({
        groupTitle: group.title,
        id: permission.id,
        title: permission.title,
      }))
    );
  }, [permissionUser, t, workspaceId]);

  const permissionTitles = useMemo(
    () =>
      new Map(
        permissionDefinitions.map((permission) => [
          permission.id,
          permission.title,
        ])
      ),
    [permissionDefinitions]
  );
  const permissionCount = totalPermissions({
    user: permissionUser,
    wsId: workspaceId,
  });

  const membersQuery = useQuery({
    queryFn: () => adapter.listMembers(workspaceId, 'all'),
    queryKey: ['workspace-access', workspaceId, 'members'],
    staleTime: 30_000,
  });
  const rolesQuery = useQuery({
    enabled: canManageRoles || mode === 'cms',
    queryFn: () =>
      adapter.listRoles(workspaceId, { pageSize: '100', q: search }),
    queryKey: ['workspace-access', workspaceId, 'roles', search],
    staleTime: 30_000,
  });
  const inviteRolesQuery = useQuery({
    enabled: inviteDialogOpen && canAssignInviteRoles,
    queryFn: () => listAllWorkspaceAccessRoles(adapter, workspaceId),
    queryKey: ['workspace-access', workspaceId, 'invite-roles'],
    staleTime: 30_000,
  });
  const memberDefaultQuery = useQuery({
    enabled: canManageRoles,
    queryFn: () => adapter.getDefaultRole(workspaceId, 'MEMBER'),
    queryKey: ['workspace-access', workspaceId, 'defaults', 'MEMBER'],
    staleTime: 30_000,
  });
  const guestDefaultQuery = useQuery({
    enabled: canManageRoles,
    queryFn: () => adapter.getDefaultRole(workspaceId, 'GUEST'),
    queryKey: ['workspace-access', workspaceId, 'defaults', 'GUEST'],
    staleTime: 30_000,
  });

  const invalidateAccessData = async () => {
    await Promise.all(
      ['members', 'roles', 'invite-roles', 'defaults'].map((part) =>
        queryClient.invalidateQueries({
          queryKey: ['workspace-access', workspaceId, part],
        })
      )
    );
  };

  const inviteMutation = useMutation({
    mutationFn: () =>
      adapter.inviteMembers(workspaceId, {
        accessPreset: inviteAccessPreset,
        confirmDefaultAdminMigration,
        emails: parseInviteEmails(inviteEmails),
        memberType: inviteAccessPreset === 'guest' ? 'GUEST' : 'MEMBER',
        roleIds:
          canAssignInviteRoles && inviteAccessPreset === 'member'
            ? inviteRoleIds
            : [],
      }),
    onError: (error) =>
      toast.error(
        isWorkspaceFullError(error)
          ? t('ws-members.free_places_full')
          : error instanceof Error
            ? error.message
            : t('common.error')
      ),
    onSuccess: async (result) => {
      setInviteEmails('');
      setInviteAccessPreset('member');
      setInviteRoleIds([]);
      setConfirmDefaultAdminMigration(false);
      setInviteDialogOpen(false);
      toast.success(result.message ?? t('ws-members.invitation-sent'));
      if (result.workspaceFull) toast.error(t('ws-members.free_places_full'));
      await invalidateAccessData();
    },
  });
  const removalErrorText = {
    creator: t('ws-members.creator_removal_refused'),
    fallback: t('common.error'),
    lastManager: t('ws-members.last_manager_removal_refused'),
    billingOpen: t('ws-members.last_member_billing_open'),
    planActive: t('ws-members.last_member_plan_active'),
  };
  const removeMemberMutation = useMutation({
    mutationFn: (payload: { email?: null | string; userId?: null | string }) =>
      adapter.removeMember(workspaceId, payload),
    onError: (error, { userId }) => {
      const isLeaving = userId != null && userId === context.currentUserId;
      toast.error(
        describeWorkspaceAccessRemovalError(error, {
          ...removalErrorText,
          unconfirmed: t('ws-members.removal_unconfirmed'),
          lastManager: isLeaving
            ? t('ws-members.last_manager_leave_refused')
            : removalErrorText.lastManager,
        }),
        getWorkspaceAccessRemovalToastOptions(
          error,
          t('ws-members.last_member_open_billing')
        )
      );
    },
    onSuccess: async () => {
      toast.success(t('common.deleted'));
      await invalidateAccessData();
    },
  });
  const updateMemberProfileMutation = useMutation({
    mutationFn: ({
      displayName,
      member,
    }: {
      displayName: null | string;
      member: InternalApiEnhancedWorkspaceMember;
    }) => {
      if (!adapter.updateMemberProfile) {
        throw new Error(t('common.error'));
      }

      return adapter.updateMemberProfile(workspaceId, {
        displayName,
        email: member.id ? null : member.email,
        userId: member.id,
      });
    },
    onError: (error) =>
      toast.error(
        error instanceof Error
          ? error.message
          : t('ws-members.profile_display_name_update_error')
      ),
    onSuccess: async () => {
      setProfileMember(null);
      toast.success(t('ws-members.profile_display_name_updated'));
      await invalidateAccessData();
    },
  });
  const roleMembershipMutation = useMutation({
    mutationFn: (payload: {
      action: 'add' | 'remove';
      roleId: string;
      userId: string;
    }) =>
      payload.action === 'add'
        ? adapter.addRoleMembers(workspaceId, payload.roleId, [payload.userId])
        : adapter.removeRoleMember(workspaceId, payload.roleId, payload.userId),
    onError: (error) =>
      toast.error(describeWorkspaceAccessRemovalError(error, removalErrorText)),
    onSuccess: async () => {
      toast.success(t('common.saved'));
      await invalidateAccessData();
    },
  });
  const invitationRoleMutation = useMutation({
    mutationFn: (payload: InvitationRoleUpdate) => {
      if (!adapter.updateInvitationRole) {
        throw new Error(t('common.error'));
      }
      return adapter.updateInvitationRole(workspaceId, payload);
    },
    onMutate: async (payload) => {
      const queryKey = ['workspace-access', workspaceId, 'members'] as const;
      await queryClient.cancelQueries({ queryKey });
      const previousMembers =
        queryClient.getQueryData<InternalApiEnhancedWorkspaceMember[]>(
          queryKey
        );
      const roleById = new Map(
        (inviteRolesQuery.data?.data ?? rolesQuery.data?.data ?? []).map(
          (role) => [role.id, role]
        )
      );
      const nextRoles = payload.roleIds.flatMap((roleId) => {
        const role = roleById.get(roleId);
        return role ? [{ id: role.id, name: role.name, permissions: [] }] : [];
      });
      const normalizedEmail = payload.email?.trim().toLowerCase() ?? null;

      queryClient.setQueryData<InternalApiEnhancedWorkspaceMember[]>(
        queryKey,
        (members = []) =>
          members.map((member) => {
            const matchesUser = Boolean(
              payload.userId && member.id === payload.userId
            );
            const matchesEmail = Boolean(
              normalizedEmail &&
              member.email?.trim().toLowerCase() === normalizedEmail
            );
            if (!member.pending || (!matchesUser && !matchesEmail)) {
              return member;
            }

            return {
              ...member,
              roles: nextRoles,
            };
          })
      );

      return { previousMembers, queryKey };
    },
    onError: (error, _payload, context) => {
      if (context?.previousMembers) {
        queryClient.setQueryData(context.queryKey, context.previousMembers);
      }
      toast.error(error instanceof Error ? error.message : t('common.error'));
    },
    onSettled: invalidateAccessData,
    onSuccess: () => {
      toast.success(t('ws-members.invitation_role_updated'));
    },
  });
  const deleteRoleMutation = useMutation({
    mutationFn: (roleId: string) => adapter.deleteRole(workspaceId, roleId),
    onError: (error) =>
      toast.error(describeWorkspaceAccessRemovalError(error, removalErrorText)),
    onSuccess: async () => {
      toast.success(t('common.deleted'));
      await invalidateAccessData();
    },
  });
  const hardenDefaultAdminMutation = useMutation({
    mutationFn: async () => {
      if (!adapter.hardenDefaultAdmin) {
        throw new Error(t('common.error'));
      }

      // Read both lists now: the cached ones can be filtered by the search box,
      // still loading, or older than a half-finished earlier attempt.
      const [currentRoles, currentMembers] = await Promise.all([
        adapter.listRoles(workspaceId, { pageSize: '100' }),
        adapter.listMembers(workspaceId, 'all'),
      ]);
      const existingAdminRole = currentRoles.data.find((role) =>
        role.permissions.some(
          (permission) => permission.id === 'admin' && permission.enabled
        )
      );
      const alreadyAssigned = new Set(
        existingAdminRole?.members?.map((member) => member.id) ?? []
      );
      const memberIds = currentMembers
        .filter(
          (member) =>
            !member.pending &&
            member.id &&
            member.workspace_member_type !== 'GUEST' &&
            !alreadyAssigned.has(member.id)
        )
        .map((member) => member.id as string);

      return adapter.hardenDefaultAdmin(workspaceId, {
        memberIds,
        permissions: [{ enabled: true, id: 'admin' }],
        roleId: existingAdminRole?.id,
        roleName: t('ws-roles.admin'),
      });
    },
    onError: async (error) => {
      // The notice on the page explains a half-finished attempt.
      if (!(error instanceof RoleMembersIncompleteError)) {
        toast.error(error instanceof Error ? error.message : t('common.error'));
      }
      await invalidateAccessData();
    },
    onSuccess: async () => {
      toast.success(t('common.saved'));
      await invalidateAccessData();
    },
  });

  const roles = rolesQuery.data?.data ?? [];
  const sortedMembers = sortMembers(membersQuery.data ?? []);
  const visibleMembers = filterWorkspaceMembers(sortedMembers, {
    ...filters,
    search,
    status,
  });
  const joinedCount = sortedMembers.filter((member) => !member.pending).length;
  const invitedCount = sortedMembers.filter((member) => member.pending).length;
  const defaultAdminEnabled = Boolean(
    memberDefaultQuery.data?.permissions.some(
      (permission) => permission.id === 'admin' && permission.enabled
    )
  );
  const filterOptions = getMemberFilterOptions(
    sortedMembers,
    permissionDefinitions
  );

  if (contextQuery.isPending) {
    return (
      <div className="space-y-4 sm:space-y-6">
        <Skeleton className="h-32 rounded-xl" />
        <Skeleton className="h-10 rounded-xl" />
        <Skeleton className="h-96 rounded-xl" />
      </div>
    );
  }

  return (
    <div className="space-y-4 sm:space-y-6">
      {showHeader ? (
        <WorkspaceAccessPageHeader
          context={context}
          invitedCount={invitedCount}
          joinedCount={joinedCount}
          mode={mode}
          totalCount={sortedMembers.length}
        />
      ) : null}

      {mode === 'workspace' &&
      canManageRoles &&
      defaultAdminEnabled &&
      adapter.hardenDefaultAdmin ? (
        <SettingItemTab
          description={
            <>
              {t('ws-members.pos_operator_admin_migration_note')}
              {hardenDefaultAdminMutation.error instanceof
              RoleMembersIncompleteError ? (
                <p className="mt-2 text-dynamic-red" role="alert">
                  {t('ws-members.default_admin_incomplete', {
                    added: hardenDefaultAdminMutation.error.addedCount,
                    total: hardenDefaultAdminMutation.error.totalCount,
                  })}
                </p>
              ) : null}
            </>
          }
          icon={<TriangleAlert className="size-4 text-dynamic-orange" />}
          title={t('ws-roles.admin_enabled_title')}
        >
          <Button
            size="sm"
            disabled={hardenDefaultAdminMutation.isPending}
            onClick={() => hardenDefaultAdminMutation.mutate()}
          >
            {t('ws-roles.create')}: {t('ws-roles.admin')}
          </Button>
        </SettingItemTab>
      ) : null}

      <Tabs
        value={activeTab}
        onValueChange={(value) => setActiveTab(value as WorkspaceAccessTab)}
      >
        <WorkspaceAccessTabsToolbar
          activeTab={activeTab}
          accessLevelsLabel={labels.accessLevelsLabel}
          canInvite={canInvite}
          canManageRoles={canManageRoles}
          disableInvite={disableInvite}
          onInviteClick={() => setInviteDialogOpen(true)}
          onSearchChange={setSearch}
          search={search}
        />

        <TabsContent value="people" className="mt-4 sm:mt-6">
          {canManageMembers ? (
            <WorkspaceAccessPlaces
              adapter={adapter}
              workspaceId={workspaceId}
            />
          ) : null}
          <SettingsSection>
            <WorkspaceAccessPeopleFilters
              filterOptions={filterOptions}
              filters={filters}
              labels={labels}
              onFiltersChange={setFilters}
              onStatusChange={setStatus}
              status={status}
            />

            <WorkspaceAccessMembers
              canEditProfiles={Boolean(adapter.updateMemberProfile)}
              canRemoveBoardGuests={adapter.removesDirectBoardGuests === true}
              canManageMembers={canManageMembers}
              canManageRoles={canManageRoles}
              canUpdateInvitationRoles={
                canManageRoles && Boolean(adapter.updateInvitationRole)
              }
              defaultAdminEnabled={defaultAdminEnabled}
              isLoading={membersQuery.isPending}
              isMutating={
                removeMemberMutation.isPending ||
                roleMembershipMutation.isPending ||
                invitationRoleMutation.isPending ||
                updateMemberProfileMutation.isPending
              }
              labels={labels}
              members={visibleMembers}
              onAssignRole={(payload) =>
                roleMembershipMutation.mutate({ ...payload, action: 'add' })
              }
              onEditMemberProfile={setProfileMember}
              onRemoveMember={(payload) => removeMemberMutation.mutate(payload)}
              onRemoveRole={(payload) =>
                roleMembershipMutation.mutate({ ...payload, action: 'remove' })
              }
              onUpdateInvitationRole={(payload) =>
                invitationRoleMutation.mutate(payload)
              }
              roles={inviteRolesQuery.data?.data ?? roles}
              searchTerm={search}
              status={status}
            />
          </SettingsSection>
        </TabsContent>

        <TabsContent value="roles" className="mt-4 sm:mt-6">
          <WorkspaceAccessRoles
            canManageRoles={canManageRoles}
            isLoading={rolesQuery.isPending}
            labels={labels}
            members={sortedMembers}
            onCreateRole={() => setRoleEditorState({ mode: 'create' })}
            onDeleteRole={(role: WorkspaceAccessRole) =>
              deleteRoleMutation.mutate(role.id)
            }
            onEditRole={(role: WorkspaceAccessRole) =>
              setRoleEditorState({ mode: 'edit', role })
            }
            permissionCount={permissionCount}
            permissionTitles={permissionTitles}
            roles={roles}
          />
        </TabsContent>

        <TabsContent value="defaults-member" className="mt-4 sm:mt-6">
          <WorkspaceAccessDefaultRoleCard
            canManageRoles={canManageRoles}
            isLoading={memberDefaultQuery.isPending}
            memberType="MEMBER"
            onEdit={(memberType) =>
              setRoleEditorState({
                memberType,
                mode: 'default',
                role: memberDefaultQuery.data ?? null,
              })
            }
            permissionCount={permissionCount}
            permissionTitles={permissionTitles}
            role={memberDefaultQuery.data}
          />
        </TabsContent>

        <TabsContent value="defaults-guest" className="mt-4 sm:mt-6">
          <WorkspaceAccessDefaultRoleCard
            canManageRoles={canManageRoles}
            isLoading={guestDefaultQuery.isPending}
            memberType="GUEST"
            onEdit={(memberType) =>
              setRoleEditorState({
                memberType,
                mode: 'default',
                role: guestDefaultQuery.data ?? null,
              })
            }
            permissionCount={permissionCount}
            permissionTitles={permissionTitles}
            role={guestDefaultQuery.data}
          />
        </TabsContent>
      </Tabs>

      <WorkspaceAccessInviteDialog
        accessPreset={inviteAccessPreset}
        canManageRoles={canAssignInviteRoles}
        confirmDefaultAdminMigration={confirmDefaultAdminMigration}
        defaultAdminEnabled={defaultAdminEnabled}
        emails={inviteEmails}
        isSubmitting={inviteMutation.isPending}
        joinedMemberCount={joinedCount}
        noRoleLabel={t('ws-members.no_role_assigned')}
        onAccessPresetChange={(value) => {
          setInviteAccessPreset(value);
          if (value === 'member') {
            setConfirmDefaultAdminMigration(false);
          } else {
            setInviteRoleIds([]);
            if (value === 'guest') {
              setConfirmDefaultAdminMigration(false);
            }
          }
        }}
        onConfirmDefaultAdminMigrationChange={setConfirmDefaultAdminMigration}
        onEmailsChange={setInviteEmails}
        onOpenChange={setInviteDialogOpen}
        onRoleIdsChange={setInviteRoleIds}
        onSubmit={() => inviteMutation.mutate()}
        open={inviteDialogOpen}
        roleIds={inviteRoleIds}
        roles={inviteRolesQuery.data?.data ?? []}
      />

      {profileMember ? (
        <WorkspaceAccessMemberProfileDialog
          key={`${profileMember.id ?? profileMember.email}-profile`}
          isSubmitting={updateMemberProfileMutation.isPending}
          member={profileMember}
          onOpenChange={(open) => {
            if (!open) setProfileMember(null);
          }}
          onSubmit={(displayName) =>
            updateMemberProfileMutation.mutate({
              displayName,
              member: profileMember,
            })
          }
          open
        />
      ) : null}

      {roleEditorState ? (
        <WorkspaceAccessRoleEditorDialog
          key={
            roleEditorState.mode === 'edit'
              ? `edit-${roleEditorState.role.id}`
              : roleEditorState.mode === 'default'
                ? `default-${roleEditorState.memberType}`
                : 'create'
          }
          adapter={adapter}
          currentUserEmail={context.currentUserEmail}
          onOpenChange={(open) => {
            if (!open) setRoleEditorState(null);
          }}
          open={Boolean(roleEditorState)}
          state={roleEditorState}
          workspaceId={workspaceId}
        />
      ) : null}

      {contextQuery.isError ? (
        <SettingsSection>
          <SettingsSectionMessage
            icon={<TriangleAlert className="h-4 w-4 shrink-0" />}
            tone="error"
          >
            {t('common.error')}
          </SettingsSectionMessage>
        </SettingsSection>
      ) : null}
    </div>
  );
}
