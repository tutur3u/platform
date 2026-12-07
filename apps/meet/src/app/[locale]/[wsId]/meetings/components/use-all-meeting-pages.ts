'use client';

import { useInfiniteQuery } from '@tanstack/react-query';
import {
  getMemberMeetings,
  type MemberMeeting,
  type MemberMeetingsPage,
} from '@tuturuuu/internal-api';
import { useMemo } from 'react';
import type { AllMeetingsTab, WorkspaceMeeting } from './workspace-groups';
import type { OlderMeetings } from './types';

const ALL_MEETINGS_PAGE_SIZE = 50;

export function allMeetingsQueryPrefix(accountId: string) {
  return ['meetings', 'all-workspaces', accountId] as const;
}

function toWorkspaceMeeting(meeting: MemberMeeting): WorkspaceMeeting {
  return {
    meeting: {
      calendar: meeting.calendar_event
        ? {
            endAt: meeting.calendar_event.end_at,
            id: meeting.calendar_event.id,
            startAt: meeting.calendar_event.start_at,
          }
        : null,
      createdAt: meeting.created_at,
      creatorId: meeting.creator_id,
      id: meeting.id,
      name: meeting.name,
      time: meeting.time,
      wsId: meeting.ws_id,
    },
    workspace: {
      avatarUrl: meeting.workspace.avatar_url,
      id: meeting.workspace.id,
      name: meeting.workspace.name,
      personal: meeting.workspace.personal,
    },
  };
}

/** Pages of the caller's meetings across every workspace they are a member of. */
export function useAllMeetingPages({
  accountId,
  tab,
}: {
  accountId: string;
  tab: AllMeetingsTab;
}) {
  const query = useInfiniteQuery({
    enabled: Boolean(accountId),
    gcTime: 15 * 60_000,
    initialPageParam: 1,
    queryFn: ({ pageParam }): Promise<MemberMeetingsPage> =>
      getMemberMeetings({
        filter: tab,
        page: pageParam,
        pageSize: ALL_MEETINGS_PAGE_SIZE,
      }),
    getNextPageParam: (last, _pages, lastPage) =>
      lastPage * ALL_MEETINGS_PAGE_SIZE < last.totalCount
        ? lastPage + 1
        : undefined,
    queryKey: [...allMeetingsQueryPrefix(accountId), tab],
    staleTime: 30_000,
  });
  const pages = query.data?.pages;
  const entries = useMemo(
    () => pages?.flatMap((page) => page.meetings.map(toWorkspaceMeeting)),
    [pages]
  );
  const more: OlderMeetings = !query.hasNextPage
    ? { kind: 'complete' }
    : query.isFetchingNextPage
      ? { kind: 'loading' }
      : query.isFetchNextPageError
        ? { kind: 'failed' }
        : { kind: 'available' };
  return { entries, more, query };
}
