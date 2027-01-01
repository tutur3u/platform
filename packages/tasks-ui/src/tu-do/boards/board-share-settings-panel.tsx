'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Trash2, Users } from '@tuturuuu/icons';
import {
  createWorkspaceTaskBoardShare,
  deleteWorkspaceTaskBoardShare,
  listWorkspaceTaskBoardShares,
  listWorkspaceTaskBoardViewableMembers,
  updateWorkspaceTaskBoardShare,
  type WorkspaceTaskBoardShare,
  type WorkspaceTaskBoardSharePermission,
  type WorkspaceTaskBoardViewableMember,
} from '@tuturuuu/internal-api/tasks';
import type { WorkspaceTaskBoard } from '@tuturuuu/types';
import { Avatar, AvatarFallback, AvatarImage } from '@tuturuuu/ui/avatar';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Combobox } from '@tuturuuu/ui/custom/combobox';
import { Input } from '@tuturuuu/ui/input';
import { LoadingPlaceholder } from '@tuturuuu/ui/loading-placeholder';
import { LoadingRegion, SkeletonList } from '@tuturuuu/ui/skeleton';
import { getInitials } from '@tuturuuu/utils/name-helper';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { BoardPublicLinkSection } from './board-public-link-section';
import { MemberAccessSummary } from './member-access-summary';
import {
  normalizeRoles,
  shareRequestOptions,
  shouldRetryShareRequest,
} from './share-request';
import { ShareSection } from './share-section';
import { ShareSectionError } from './share-section-error';

interface BoardShareSettingsPanelProps {
  board: Pick<WorkspaceTaskBoard, 'id' | 'name'>;
  enabled?: boolean;
  wsId: string;
}

function shareDisplayName(share: WorkspaceTaskBoardShare, guestName: string) {
  return (
    share.user?.display_name ||
    (share.user?.handle ? `@${share.user.handle}` : null) ||
    share.email ||
    guestName
  );
}

function viewableMemberDisplayName(member: WorkspaceTaskBoardViewableMember) {
  return (
    member.display_name ||
    (member.handle ? `@${member.handle}` : null) ||
    member.email ||
    member.user_id
  );
}

export function BoardShareSettingsPanel({
  board,
  enabled = true,
  wsId,
}: BoardShareSettingsPanelProps) {
  const t = useTranslations();
  const guestName = t('ws-task-boards.share.guest_name');
  const queryClient = useQueryClient();
  const [email, setEmail] = useState('');
  const [permission, setPermission] =
    useState<WorkspaceTaskBoardSharePermission>('view');
  const [membersOpen, setMembersOpen] = useState(false);
  const [guestsOpen, setGuestsOpen] = useState(false);

  const queryKey = ['task-board-shares', wsId, board.id] as const;
  const sharesQuery = useQuery({
    queryKey,
    queryFn: ({ signal }) =>
      listWorkspaceTaskBoardShares(wsId, board.id, shareRequestOptions(signal)),
    enabled: enabled && guestsOpen,
    retry: shouldRetryShareRequest,
  });
  const viewableMembersQuery = useQuery({
    // Keep the full access response separate from the bulk-assignee cache,
    // which stores a normalized WorkspaceMember array under a similar key.
    queryKey: ['task-board-share-viewable-members', wsId, board.id] as const,
    queryFn: ({ signal }) =>
      listWorkspaceTaskBoardViewableMembers(
        wsId,
        board.id,
        shareRequestOptions(signal)
      ),
    enabled: enabled && membersOpen,
    retry: shouldRetryShareRequest,
    staleTime: 60_000,
  });

  const createMutation = useMutation({
    mutationFn: () =>
      createWorkspaceTaskBoardShare(wsId, board.id, {
        email,
        permission,
      }),
    onSuccess: () => {
      setEmail('');
      setPermission('view');
      void queryClient.invalidateQueries({ queryKey });
      toast.success(t('ws-task-boards.share.saved'));
    },
    onError: () => {
      toast.error(t('common.error'));
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({
      nextPermission,
      shareId,
    }: {
      nextPermission: WorkspaceTaskBoardSharePermission;
      shareId: string;
    }) =>
      updateWorkspaceTaskBoardShare(wsId, board.id, {
        shareId,
        permission: nextPermission,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey });
    },
    onError: () => {
      toast.error(t('common.error'));
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (shareId: string) =>
      deleteWorkspaceTaskBoardShare(wsId, board.id, shareId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey });
      toast.success(t('ws-task-boards.share.removed'));
    },
    onError: () => {
      toast.error(t('common.error'));
    },
  });

  const shares = Array.isArray(sharesQuery.data?.shares)
    ? sharesQuery.data.shares
    : [];
  const members = Array.isArray(viewableMembersQuery.data?.members)
    ? viewableMembersQuery.data.members
    : undefined;
  const membersCount = members?.length;
  const membersStatusBadge = viewableMembersQuery.isLoading ? (
    <LoadingPlaceholder
      srLabel={t('common.loading')}
      className="h-5 w-8 rounded-full"
    />
  ) : typeof membersCount === 'number' ? (
    <Badge variant="secondary" className="px-2 py-0.5 text-[10px]">
      {membersCount}
    </Badge>
  ) : (
    <Badge variant="outline" className="px-2 py-0.5 text-[10px]">
      {t('common.workspace')}
    </Badge>
  );
  const guestsStatusBadge = sharesQuery.isLoading ? (
    <LoadingPlaceholder
      srLabel={t('common.loading')}
      className="h-5 w-8 rounded-full"
    />
  ) : shares.length ? (
    <Badge variant="secondary" className="px-2 py-0.5 text-[10px]">
      {shares.length}
    </Badge>
  ) : (
    <Badge variant="outline" className="px-2 py-0.5 text-[10px]">
      {t('common.none')}
    </Badge>
  );
  const canSubmit =
    email.trim().length > 0 &&
    !createMutation.isPending &&
    !sharesQuery.isLoading;
  const permissionOptions = [
    {
      value: 'view',
      label: t('ws-task-boards.share.permission.view'),
    },
    {
      value: 'edit',
      label: t('ws-task-boards.share.permission.edit'),
    },
  ];

  return (
    <div className="space-y-2">
      <BoardPublicLinkSection boardId={board.id} open={enabled} wsId={wsId} />

      <ShareSection
        open={membersOpen}
        onOpenChange={setMembersOpen}
        title={t('ws-task-boards.share.workspace_members.title')}
        tooltip={t('ws-task-boards.share.workspace_members.tooltip')}
        icon={<Users className="h-4 w-4 text-muted-foreground" />}
        statusBadge={membersStatusBadge}
      >
        {viewableMembersQuery.isLoading ? (
          <LoadingRegion srLabel={t('common.loading')}>
            <SkeletonList rows={3} withSubtitle={false} />
          </LoadingRegion>
        ) : viewableMembersQuery.isError ? (
          <ShareSectionError
            error={viewableMembersQuery.error}
            onRetry={() => void viewableMembersQuery.refetch()}
          />
        ) : (members ?? []).length === 0 ? (
          <div className="text-muted-foreground text-sm">
            {t('ws-task-boards.share.workspace_members.empty')}
          </div>
        ) : (
          <div className="divide-y rounded-md border">
            {members?.map((member) => (
              <div key={member.user_id} className="flex items-center gap-3 p-3">
                <Avatar className="h-8 w-8 shrink-0">
                  <AvatarImage src={member.avatar_url ?? undefined} />
                  <AvatarFallback>
                    {getInitials(viewableMemberDisplayName(member))}
                  </AvatarFallback>
                </Avatar>
                {/* The name gets the room. It was being squeezed to a few
                    characters by badges that repeat across every row. */}
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium text-sm">
                    {viewableMemberDisplayName(member)}
                  </div>
                  <div className="truncate text-muted-foreground text-xs">
                    {member.email || member.user_id}
                  </div>
                </div>
                <MemberAccessSummary
                  details={[
                    ...(member.is_creator
                      ? [
                          {
                            id: 'creator',
                            label: t(
                              'ws-task-boards.share.workspace_members.creator'
                            ),
                          },
                        ]
                      : []),
                    ...normalizeRoles(member.roles).map((role) => ({
                      id: role.id,
                      label: role.name,
                    })),
                    {
                      id: 'membership',
                      label: t('ws-task-boards.share.workspace_members.badge'),
                    },
                  ]}
                  permissionLabel={t(
                    member.permission === 'edit'
                      ? 'ws-task-boards.share.permission.edit'
                      : 'ws-task-boards.share.permission.view'
                  )}
                  permissionTone={
                    member.permission === 'edit' ? 'edit' : 'view'
                  }
                  srLabel={viewableMemberDisplayName(member)}
                />
              </div>
            ))}
          </div>
        )}
      </ShareSection>

      <ShareSection
        open={guestsOpen}
        onOpenChange={setGuestsOpen}
        title={t('ws-task-boards.share.guests.title')}
        tooltip={t('ws-task-boards.share.guests.tooltip')}
        icon={<Users className="h-4 w-4 text-muted-foreground" />}
        statusBadge={guestsStatusBadge}
      >
        <div className="space-y-3">
          <div className="grid gap-2 sm:grid-cols-[1fr_8rem_auto]">
            <Input
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder={t('ws-task-boards.share.email_placeholder')}
            />
            <Combobox
              mode="single"
              options={permissionOptions}
              selected={permission}
              onChange={(value) =>
                setPermission(value as WorkspaceTaskBoardSharePermission)
              }
              placeholder={t('ws-task-boards.share.permission.view')}
              searchPlaceholder={t('common.search_members')}
              className="[&_button]:h-9"
            />
            <Button
              type="button"
              onClick={() => createMutation.mutate()}
              disabled={!canSubmit}
            >
              {createMutation.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                t('common.share')
              )}
            </Button>
          </div>

          {sharesQuery.isLoading ? (
            <LoadingRegion
              srLabel={t('common.loading')}
              className="divide-y rounded-md border"
            >
              <SkeletonList
                rows={2}
                withTrailing
                className="divide-y"
                rowClassName="p-3"
              />
            </LoadingRegion>
          ) : sharesQuery.isError ? (
            <ShareSectionError
              error={sharesQuery.error}
              onRetry={() => void sharesQuery.refetch()}
            />
          ) : shares.length === 0 ? (
            <div className="rounded-md border border-dashed p-4 text-muted-foreground text-sm">
              {t('ws-task-boards.share.empty')}
            </div>
          ) : (
            <div className="divide-y rounded-md border">
              {shares.map((share) => (
                <div key={share.id} className="flex items-center gap-3 p-3">
                  <Avatar className="h-8 w-8 shrink-0">
                    <AvatarImage src={share.user?.avatar_url ?? undefined} />
                    <AvatarFallback>
                      {getInitials(shareDisplayName(share, guestName))}
                    </AvatarFallback>
                  </Avatar>
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium text-sm">
                      {shareDisplayName(share, guestName)}
                    </div>
                    {share.email && (
                      <div className="truncate text-muted-foreground text-xs">
                        {share.email}
                      </div>
                    )}
                  </div>

                  {/* The section is titled "Direct board guests"; repeating
                      "Guest access" on every row only competed with the name
                      for space. */}
                  <Combobox
                    mode="single"
                    options={permissionOptions}
                    selected={share.permission}
                    onChange={(value) =>
                      updateMutation.mutate({
                        shareId: share.id,
                        nextPermission:
                          value as WorkspaceTaskBoardSharePermission,
                      })
                    }
                    placeholder={t('ws-task-boards.share.permission.view')}
                    searchPlaceholder={t('common.search_members')}
                    className="w-24 shrink-0 sm:w-28 [&_button]:h-9"
                  />

                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="shrink-0"
                    onClick={() => deleteMutation.mutate(share.id)}
                    disabled={deleteMutation.isPending}
                    aria-label={t('common.remove')}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>
      </ShareSection>
    </div>
  );
}
