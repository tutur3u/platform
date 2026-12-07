import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';

export type MemberMeetingsFilter = 'upcoming' | 'past';

/** How long a meeting without a Calendar end is assumed to last. */
const DEFAULT_MEETING_DURATION_MS = 60 * 60 * 1000;
/** Meetings that started longer ago than this are past whatever their Calendar. */
const RECENT_LOOKBACK_MS = 24 * 60 * 60 * 1000;
const RECENT_CANDIDATE_LIMIT = 200;
const PERMISSION_CHECK_CONCURRENCY = 10;
const CALENDAR_PERMISSION = 'manage_calendar';

export interface MemberMeetingWorkspace {
  id: string;
  name: string | null;
  personal: boolean;
  avatar_url: string | null;
}

export interface MemberMeetingCalendarEvent {
  id: string;
  start_at: string;
  end_at: string;
}

export interface MemberMeeting {
  id: string;
  name: string;
  time: string;
  created_at: string;
  creator_id: string;
  ws_id: string;
  workspace: MemberMeetingWorkspace;
  calendar_event: MemberMeetingCalendarEvent | null;
}

export type MemberMeetingsResult =
  | {
      ok: true;
      meetings: MemberMeeting[];
      totalCount: number;
    }
  | { ok: false; reason: 'memberships' | 'meetings' };

interface MembershipRow {
  ws_id: string;
  workspaces: (MemberMeetingWorkspace & { deleted: boolean | null }) | null;
}

interface MeetingRow {
  id: string;
  name: string;
  time: string;
  created_at: string;
  creator_id: string;
  ws_id: string;
}

interface CalendarEventRow {
  id?: string;
  ws_id: string;
  start_at: string;
  end_at: string;
  scheduling_metadata: unknown;
}

function meetingIdOf(metadata: unknown) {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata))
    return null;
  const { type, meeting_id: meetingId } = metadata as Record<string, unknown>;
  return type === 'tuturuuu_meeting' && typeof meetingId === 'string'
    ? meetingId
    : null;
}

/**
 * Workspaces the actor belongs to as a MEMBER. GUEST rows and deleted
 * workspaces are excluded. This is the only source of workspace ids for the
 * meeting reads below, so it is the access boundary of the whole listing.
 */
async function loadMemberWorkspaces(db: TypedSupabaseClient, userId: string) {
  const { data, error } = await db
    .from('workspace_members')
    .select('ws_id, workspaces!inner(id, name, personal, avatar_url, deleted)')
    .eq('user_id', userId)
    .eq('type', 'MEMBER');
  if (error) {
    console.error('Failed to load meeting workspaces', { error });
    return null;
  }
  const workspaces = new Map<string, MemberMeetingWorkspace>();
  for (const row of (data ?? []) as unknown as MembershipRow[]) {
    const workspace = row.workspaces;
    if (!workspace || workspace.deleted) continue;
    workspaces.set(row.ws_id, {
      avatar_url: workspace.avatar_url,
      id: workspace.id,
      name: workspace.name,
      personal: workspace.personal,
    });
  }
  return workspaces;
}

/**
 * Calendar events keyed by meeting. An event counts only when it sits in the
 * workspace that owns the meeting: members can write `scheduling_metadata` in
 * their own workspace, so a matching meeting id alone proves nothing.
 */
function eventsByMeeting(
  rows: CalendarEventRow[],
  workspaceOf: Map<string, string>
) {
  const events = new Map<string, CalendarEventRow>();
  for (const event of rows) {
    const meetingId = meetingIdOf(event.scheduling_metadata);
    if (!meetingId || events.has(meetingId)) continue;
    if (workspaceOf.get(meetingId) !== event.ws_id) continue;
    events.set(meetingId, event);
  }
  return events;
}

function instantMs(value: string | null | undefined) {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Whether a meeting is still upcoming at `now`, by the same rule as the Meet
 * app's meeting window: it runs from its Calendar start (or its time) to the
 * Calendar end, or for one hour when the end is missing or not after the start.
 */
function isUpcoming(
  meeting: Pick<MeetingRow, 'time'>,
  event: CalendarEventRow | undefined,
  now: number
) {
  const calendarStart = instantMs(event?.start_at);
  const start = calendarStart ?? instantMs(meeting.time);
  if (start === null) return false;
  const calendarEnd = calendarStart === null ? null : instantMs(event?.end_at);
  const end =
    calendarEnd !== null && calendarEnd > start
      ? calendarEnd
      : start + DEFAULT_MEETING_DURATION_MS;
  return end > now;
}

/**
 * Ids of meetings that started within the lookback window and are still
 * upcoming. Calendar events can lengthen a meeting past its default hour or
 * end it earlier, so only the recent window needs this per-meeting check;
 * everything starting at or after `now` is upcoming, everything older is past.
 */
async function loadRecentUpcomingIds(
  db: TypedSupabaseClient,
  admin: TypedSupabaseClient,
  workspaceIds: string[],
  now: number
) {
  const { data: candidates, error } = await db
    .from('workspace_meetings')
    .select('id, ws_id, time')
    .in('ws_id', workspaceIds)
    .gte('time', new Date(now - RECENT_LOOKBACK_MS).toISOString())
    .lt('time', new Date(now).toISOString())
    .order('time', { ascending: false })
    .limit(RECENT_CANDIDATE_LIMIT);
  if (error || !candidates?.length) return [];

  const rows = candidates as unknown as Pick<
    MeetingRow,
    'id' | 'ws_id' | 'time'
  >[];
  const workspaceOf = new Map(rows.map((row) => [row.id, row.ws_id]));
  const { data: events, error: eventsError } = await admin
    .from('workspace_calendar_events')
    .select('ws_id, start_at, end_at, scheduling_metadata')
    .in('ws_id', workspaceIds)
    .in('scheduling_metadata->>meeting_id', [...workspaceOf.keys()]);
  const byMeeting = eventsError
    ? new Map<string, CalendarEventRow>()
    : eventsByMeeting(
        (events ?? []) as unknown as CalendarEventRow[],
        workspaceOf
      );
  return rows
    .filter((row) => isUpcoming(row, byMeeting.get(row.id), now))
    .map((row) => row.id);
}

async function managedWorkspaceIds(
  db: TypedSupabaseClient,
  userId: string,
  workspaceIds: string[]
) {
  const managed: string[] = [];
  for (let i = 0; i < workspaceIds.length; i += PERMISSION_CHECK_CONCURRENCY) {
    const chunk = workspaceIds.slice(i, i + PERMISSION_CHECK_CONCURRENCY);
    const results = await Promise.all(
      chunk.map(async (wsId) => {
        const { data, error } = await db.rpc('has_workspace_permission', {
          p_permission: CALENDAR_PERMISSION,
          p_user_id: userId,
          p_ws_id: wsId,
        });
        return !error && data === true ? wsId : null;
      })
    );
    for (const wsId of results) if (wsId !== null) managed.push(wsId);
  }
  return managed;
}

/** Calendar events of the page's meetings, only in workspaces the actor manages. */
async function loadCalendarEvents(
  db: TypedSupabaseClient,
  admin: TypedSupabaseClient,
  userId: string,
  meetings: MeetingRow[]
) {
  const events = new Map<string, MemberMeetingCalendarEvent>();
  const permitted = await managedWorkspaceIds(db, userId, [
    ...new Set(meetings.map((meeting) => meeting.ws_id)),
  ]);
  if (permitted.length === 0) return events;

  const managedMeetings = meetings.filter((meeting) =>
    permitted.includes(meeting.ws_id)
  );
  const { data, error } = await admin
    .from('workspace_calendar_events')
    .select('id, ws_id, start_at, end_at, scheduling_metadata')
    .in('ws_id', permitted)
    .in(
      'scheduling_metadata->>meeting_id',
      managedMeetings.map((meeting) => meeting.id)
    );
  if (error) {
    console.warn('Failed to load meeting Calendar links', { error });
    return events;
  }
  const accepted = eventsByMeeting(
    (data ?? []) as unknown as CalendarEventRow[],
    new Map(managedMeetings.map((meeting) => [meeting.id, meeting.ws_id]))
  );
  for (const [meetingId, event] of accepted)
    events.set(meetingId, {
      end_at: event.end_at,
      id: event.id as string,
      start_at: event.start_at,
    });
  return events;
}

/**
 * Meetings of every workspace the actor is a MEMBER of, one page of the
 * upcoming (soonest first) or past (newest first) list.
 *
 * `db` may be an admin client, which bypasses row-level security, so scope is
 * explicit: every read is bounded by the actor's MEMBER workspace ids.
 */
export async function loadMemberMeetings({
  db,
  admin,
  userId,
  filter,
  page,
  pageSize,
  now = Date.now(),
}: {
  db: TypedSupabaseClient;
  admin: TypedSupabaseClient;
  userId: string;
  filter: MemberMeetingsFilter;
  page: number;
  pageSize: number;
  now?: number;
}): Promise<MemberMeetingsResult> {
  const workspaces = await loadMemberWorkspaces(db, userId);
  if (!workspaces) return { ok: false, reason: 'memberships' };
  const workspaceIds = [...workspaces.keys()];
  if (workspaceIds.length === 0)
    return { meetings: [], ok: true, totalCount: 0 };

  const nowIso = new Date(now).toISOString();
  const recentIds = await loadRecentUpcomingIds(db, admin, workspaceIds, now);
  const recentList = `(${recentIds.join(',')})`;

  let query = db
    .from('workspace_meetings')
    .select('id, name, time, created_at, creator_id, ws_id', {
      count: 'exact',
    })
    .in('ws_id', workspaceIds);
  if (filter === 'upcoming') {
    // Not yet started, or started recently and still running by its window.
    query = query.or(
      recentIds.length > 0
        ? `time.gte.${nowIso},id.in.${recentList}`
        : `time.gte.${nowIso}`
    );
  } else {
    query = query.lt('time', nowIso);
    if (recentIds.length > 0) query = query.not('id', 'in', recentList);
  }
  const ascending = filter === 'upcoming';
  const offset = (page - 1) * pageSize;
  const { data, error, count } = await query
    .order('time', { ascending })
    .order('id', { ascending })
    .range(offset, offset + pageSize - 1);
  if (error) {
    console.error('Error fetching member meetings:', error);
    return { ok: false, reason: 'meetings' };
  }

  const rows = ((data ?? []) as unknown as MeetingRow[]).filter((row) =>
    workspaces.has(row.ws_id)
  );
  const events =
    rows.length > 0
      ? await loadCalendarEvents(db, admin, userId, rows)
      : new Map<string, MemberMeetingCalendarEvent>();

  return {
    meetings: rows.map((row) => ({
      ...row,
      calendar_event: events.get(row.id) ?? null,
      workspace: workspaces.get(row.ws_id) as MemberMeetingWorkspace,
    })),
    ok: true,
    totalCount: count ?? 0,
  };
}
