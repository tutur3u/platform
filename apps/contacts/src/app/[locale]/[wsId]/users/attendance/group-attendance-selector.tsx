'use client';

import { mountedFetch } from '@/lib/mounted-api';

import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { CalendarDays, Check, ChevronsUpDown, Users } from '@tuturuuu/icons';
import {
  getWorkspaceUserGroupAttendanceShowManagers,
  listWorkspaceUserGroupAttendanceMembers,
  listWorkspaceUserGroupSessions,
} from '@tuturuuu/internal-api';
import {
  filterWorkspaceUserGroupAttendanceMembers,
  workspaceUserGroupAttendanceShowManagersQueryKey,
} from '@tuturuuu/internal-api/user-group-attendance';
import {
  getNextWorkspaceUserGroupsPageParam,
  listWorkspaceUserGroups,
} from '@tuturuuu/internal-api/user-groups';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@tuturuuu/ui/card';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@tuturuuu/ui/command';
import { useDebounce } from '@tuturuuu/ui/hooks/use-debounce';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { Separator } from '@tuturuuu/ui/separator';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { toast } from '@tuturuuu/ui/sonner';
import { LoadingRows } from '@/components/loading-rows';
import GroupAttendanceClient from '@tuturuuu/users-ui/components/group-attendance-client';
import { attendanceSessionRange } from '@tuturuuu/users-ui/components/group-attendance-utils';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { useQueryState } from 'nuqs';
import { useEffect, useMemo, useState } from 'react';

type Member = {
  id: string;
  role?: string | null;
  display_name?: string | null;
  full_name?: string | null;
  email?: string | null;
  phone?: string | null;
  avatar_url?: string | null;
};

interface Props {
  wsId: string;
  workspaceUserId?: string;
  hasManageUsers: boolean;
  canUpdateAttendance: boolean;
  workspaceTimezone: string;
}

interface GroupOption {
  id: string;
  name: string | null;
}

interface GroupsPageResponse {
  count?: number;
  data?: GroupOption[];
  pageSize?: number;
}

const GROUPS_PAGE_SIZE = 50;

async function fetchGroupsPage({
  wsId,
  query,
  page,
  workspaceUserId,
  hasManageUsers,
}: {
  wsId: string;
  query: string;
  page: number;
  workspaceUserId?: string;
  hasManageUsers: boolean;
}): Promise<Required<GroupsPageResponse>> {
  const payload = await listWorkspaceUserGroups(wsId, {
    page,
    pageSize: GROUPS_PAGE_SIZE,
    q: query.trim() || undefined,
    userId: workspaceUserId && !hasManageUsers ? workspaceUserId : undefined,
  });

  return {
    count: payload.count,
    data: payload.data,
    pageSize: GROUPS_PAGE_SIZE,
  };
}

export default function GroupAttendanceSelector({
  wsId,
  workspaceUserId,
  hasManageUsers,
  canUpdateAttendance,
  workspaceTimezone,
}: Props) {
  const t = useTranslations();
  const tc = useTranslations('common');

  const [open, setOpen] = useState(false);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [, setSessionId] = useQueryState('session');
  const [hasUnsavedMarks, setHasUnsavedMarks] = useState(false);

  const [query, setQuery] = useState('');
  const [debouncedQuery] = useDebounce(query, 300);

  const groupsQuery = useInfiniteQuery({
    queryKey: [
      'user-groups-attendance',
      wsId,
      workspaceUserId,
      hasManageUsers,
      debouncedQuery,
    ],
    initialPageParam: 1,
    queryFn: ({ pageParam }) =>
      fetchGroupsPage({
        wsId,
        query: debouncedQuery,
        page: pageParam,
        workspaceUserId,
        hasManageUsers,
      }),
    getNextPageParam: getNextWorkspaceUserGroupsPageParam,
    enabled: !!wsId && (hasManageUsers || !!workspaceUserId),
    staleTime: 5 * 60 * 1000, // 5 minutes
  });

  // Fetch selected group details (to display correct name even if not in search results)
  const selectedGroupQuery = useQuery({
    queryKey: ['selected-group-details-attendance', wsId, selectedGroupId],
    queryFn: async () => {
      if (!selectedGroupId) return null;
      const res = await mountedFetch(
        `/api/v1/workspaces/${wsId}/user-groups/${selectedGroupId}`,
        { cache: 'no-store' }
      );
      if (!res.ok) return null;
      const { data } = await res.json();
      return data;
    },
    enabled: !!selectedGroupId,
    staleTime: 10 * 60 * 1000, // 10 minutes
  });

  const groups = useMemo(
    () => (groupsQuery.data?.pages ?? []).flatMap((page) => page.data),
    [groupsQuery.data?.pages]
  );
  const selectedGroup =
    groups.find((group) => group.id === selectedGroupId) ??
    selectedGroupQuery.data;

  useEffect(() => {
    if (!selectedGroupId && groups[0]?.id) {
      setSelectedGroupId(groups[0].id);
    }
  }, [groups, selectedGroupId]);

  // A new seed key would unmount the editor and discard drafts at midnight.
  const [range] = useState(() => attendanceSessionRange(new Date()));
  const {
    data: groupData,
    dataUpdatedAt,
    isLoading: isLoadingSessions,
    isPlaceholderData,
    isError: isSessionsError,
    refetch: retrySessions,
  } = useQuery({
    queryKey: [
      'attendance-group-with-cancellations',
      wsId,
      selectedGroupId,
      range,
    ],
    queryFn: async () => {
      if (!selectedGroupId) return null;
      const [res, schedule] = await Promise.all([
        mountedFetch(
          `/api/v1/workspaces/${wsId}/user-groups/${selectedGroupId}`,
          {
            cache: 'no-store',
          }
        ),
        listWorkspaceUserGroupSessions(wsId, {
          ...range,
          groupId: selectedGroupId,
          includeCancelled: true,
        }),
      ]);
      if (!res.ok) throw new Error('Failed to fetch group details');
      if (!Array.isArray(schedule.data))
        throw new Error('Invalid session list');
      const { data } = await res.json();
      return {
        range,
        sessions: schedule.data,
        startingDate: (data?.starting_date ?? null) as string | null,
        endingDate: (data?.ending_date ?? null) as string | null,
      };
    },
    enabled: !!selectedGroupId,
    staleTime: 60 * 1000,
  });

  // Fetch members
  const { data: members = [], isLoading: isLoadingMembers } = useQuery<
    Member[]
  >({
    queryKey: [
      'workspaces',
      wsId,
      'users',
      'groups',
      selectedGroupId,
      'members',
    ],
    queryFn: async () => {
      if (!selectedGroupId) return [];
      const response = await listWorkspaceUserGroupAttendanceMembers(
        wsId,
        selectedGroupId,
        { limit: 1000 }
      );
      return response.data as Member[];
    },
    enabled: !!selectedGroupId,
    staleTime: 60 * 1000,
  });

  const {
    data: showManagers,
    isError: isManagersConfigError,
    isFetching: isRefreshingManagersConfig,
    isLoading: isLoadingManagersConfig,
  } = useQuery({
    queryKey: workspaceUserGroupAttendanceShowManagersQueryKey(wsId),
    queryFn: () => getWorkspaceUserGroupAttendanceShowManagers(wsId),
    staleTime: 0,
    refetchOnWindowFocus: 'always',
  });
  const canShowManagers =
    showManagers === true &&
    !isRefreshingManagersConfig &&
    !isManagersConfigError;
  const isLoadingData =
    isLoadingSessions ||
    isPlaceholderData ||
    isLoadingMembers ||
    isLoadingManagersConfig;
  const selectedGroupSessions = groupData?.sessions?.length ?? 0;
  const selectedGroupMembers = filterWorkspaceUserGroupAttendanceMembers(
    members,
    canShowManagers
  ).length;

  return (
    <div className="space-y-6">
      <Card className="overflow-hidden border-primary/10 bg-linear-to-br from-primary/5 via-background to-background">
        <CardHeader className="gap-2">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <CardTitle>{t('ws-user-attendance.selector_title')}</CardTitle>
              <CardDescription>
                {t('ws-user-attendance.selector_description')}
              </CardDescription>
            </div>
            {selectedGroup && (
              <Badge variant="secondary" className="max-w-full truncate">
                {t('ws-user-attendance.selected_group_label', {
                  name: selectedGroup.name,
                })}
              </Badge>
            )}
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
              <Button
                variant="outline"
                role="combobox"
                aria-expanded={open}
                className="h-11 w-full justify-between bg-background/80"
              >
                <span className="truncate">
                  {selectedGroup
                    ? selectedGroup.name
                    : t('ws-user-groups.select_group_placeholder')}
                </span>
                <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" />
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-100 max-w-(--radix-popover-trigger-width) p-0">
              <Command shouldFilter={false}>
                <CommandInput
                  placeholder={t('ws-user-groups.select_group_placeholder')}
                  value={query}
                  onValueChange={setQuery}
                />
                <CommandList
                  onScroll={(event) => {
                    if (
                      !groupsQuery.hasNextPage ||
                      groupsQuery.isFetchingNextPage
                    )
                      return;

                    const element = event.currentTarget;
                    const remainingScrollDistance =
                      element.scrollHeight -
                      element.scrollTop -
                      element.clientHeight;

                    if (remainingScrollDistance <= 48) {
                      void groupsQuery.fetchNextPage();
                    }
                  }}
                >
                  {groupsQuery.isLoading ? (
                    <LoadingRows srLabel={tc('loading')} className="p-1" />
                  ) : groups.length > 0 ? (
                    <>
                      <CommandGroup>
                        {groups.map((group) => (
                          <CommandItem
                            key={group.id}
                            value={group.name || ''}
                            onSelect={() => {
                              setOpen(false);
                              if (group.id === selectedGroupId) return;
                              if (hasUnsavedMarks) {
                                toast.warning(
                                  t(
                                    'ws-user-group-attendance.unsaved_changes_message'
                                  )
                                );
                                return;
                              }
                              // The chosen lesson belongs to the class left.
                              void setSessionId(null);
                              setSelectedGroupId(group.id);
                            }}
                          >
                            <Check
                              className={cn(
                                'mr-2 h-4 w-4',
                                selectedGroupId === group.id
                                  ? 'opacity-100'
                                  : 'opacity-0'
                              )}
                            />
                            {group.name}
                          </CommandItem>
                        ))}
                      </CommandGroup>
                      {groupsQuery.isFetchingNextPage && (
                        <LoadingRows
                          srLabel={tc('loading')}
                          rows={1}
                          className="p-1"
                        />
                      )}
                    </>
                  ) : (
                    <CommandEmpty>
                      {query
                        ? tc('no_results_found')
                        : t('ws-user-groups.search_group_placeholder')}
                    </CommandEmpty>
                  )}
                  {groupsQuery.isError && (
                    <div className="px-2 py-2 text-center text-destructive text-sm">
                      {groupsQuery.error instanceof Error
                        ? groupsQuery.error.message
                        : tc('error')}
                    </div>
                  )}
                </CommandList>
              </Command>
            </PopoverContent>
          </Popover>

          <div className="flex flex-wrap gap-2 text-muted-foreground text-sm">
            <Badge variant="outline" className="gap-1.5 rounded-full">
              <CalendarDays className="h-3.5 w-3.5" />
              {t('ws-user-attendance.group_scope_badge')}
            </Badge>
            {selectedGroup && !isLoadingData && !isSessionsError && (
              <>
                <Badge variant="outline" className="gap-1.5 rounded-full">
                  <Users className="h-3.5 w-3.5" />
                  {t('ws-user-attendance.members_badge', {
                    count: selectedGroupMembers,
                  })}
                </Badge>
                <Badge variant="outline" className="rounded-full">
                  {t('ws-user-attendance.sessions_badge', {
                    count: selectedGroupSessions,
                  })}
                </Badge>
              </>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Attendance Manager */}
      {/* A search can hide the open class; its editor holds unsaved marks. */}
      {selectedGroupId && (
        <>
          <Separator />
          {isLoadingData && (
            <div className="space-y-4">
              <Skeleton className="h-8 w-48" />
              <Skeleton className="h-64 w-full" />
            </div>
          )}
          {!isLoadingData && (isSessionsError || !groupData) && (
            <div role="alert" className="space-y-2">
              <p>{t('ws-user-group-attendance.sessions_load_error')}</p>
              <Button variant="outline" onClick={() => void retrySessions()}>
                {t('ws-user-group-attendance.retry')}
              </Button>
            </div>
          )}
          {!isLoadingData && groupData && (
            <GroupAttendanceClient
              wsId={wsId}
              groupId={selectedGroupId}
              initialSessions={groupData.sessions}
              initialSessionRange={groupData.range}
              initialSessionsUpdatedAt={dataUpdatedAt}
              initialMembers={members}
              initialShowManagers={canShowManagers}
              canUpdateAttendance={canUpdateAttendance && !isSessionsError}
              startingDate={groupData.startingDate}
              endingDate={groupData.endingDate}
              workspaceTimezone={workspaceTimezone}
              onUnsavedMarksChange={setHasUnsavedMarks}
            />
          )}
        </>
      )}
    </div>
  );
}
