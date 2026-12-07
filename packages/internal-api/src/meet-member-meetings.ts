import { getInternalApiClient, type InternalApiClientOptions } from './client';

export type MemberMeetingsFilter = 'upcoming' | 'past';

export interface MemberMeetingsWorkspace {
  id: string;
  name: string | null;
  personal: boolean;
  avatar_url: string | null;
}

/** One meeting of any workspace the caller is a MEMBER of. */
export interface MemberMeeting {
  id: string;
  name: string;
  time: string;
  created_at: string;
  creator_id: string;
  /** The owning workspace; row actions must target it. */
  ws_id: string;
  workspace: MemberMeetingsWorkspace;
  /** Present only in workspaces where the caller can manage the Calendar. */
  calendar_event: { id: string; start_at: string; end_at: string } | null;
}

export interface MemberMeetingsPage {
  filter: MemberMeetingsFilter;
  meetings: MemberMeeting[];
  totalCount: number;
  page: number;
  pageSize: number;
}

/**
 * One page of the caller's meetings across every MEMBER workspace: upcoming
 * soonest first, or past newest first.
 */
export function getMemberMeetings(
  query: { filter: MemberMeetingsFilter; page: number; pageSize: number },
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<MemberMeetingsPage>(
    '/api/v1/users/me/meetings',
    { cache: 'no-store', query }
  );
}
