import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import type { Json } from '@tuturuuu/types';
import { meetRoomUrl } from '@tuturuuu/utils/meet-room-code';
import { canReadWorkspaceTasks } from '@tuturuuu/utils/workspace-task-read-access';
import {
  assertNativeInvitationEvent,
  type CalendarEventRow,
  ensureInvitationSettings,
  InvitationError,
  loadInvitationEvent,
} from './context';

/**
 * The meeting's room link (`/r/<room code>`), the same URL Meet stores when it
 * schedules a meeting, so the event location and the join button agree.
 */
export function meetingUrlFor(meetingId: string) {
  return meetRoomUrl(meetingId);
}

function schedulingMetadata(event: CalendarEventRow) {
  const value = event.scheduling_metadata;
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, Json>)
    : null;
}

/**
 * Create a Tuturuuu Meet room for an event (or link an existing room of the
 * same workspace) and record it as the event's conferencing link. Events
 * without other scheduling metadata also carry the `tuturuuu_meeting`
 * marker, which Meet uses to show the scheduled event. Only a creation asks
 * `canHostMeeting`, the Meet hosting gate; linking an existing room does not
 * create one.
 */
export async function linkEventMeeting(
  sbAdmin: TypedSupabaseClient,
  input: {
    wsId: string;
    eventId: string;
    actorUserId: string;
    meetingId?: string;
    decrypt: (event: CalendarEventRow) => Promise<CalendarEventRow>;
    canHostMeeting: () => Promise<boolean>;
  }
) {
  const stored = await loadInvitationEvent(sbAdmin, input.wsId, input.eventId);
  assertNativeInvitationEvent(stored);
  const settings = await ensureInvitationSettings(sbAdmin, {
    wsId: input.wsId,
    eventId: input.eventId,
    organizerUserId: input.actorUserId,
  });
  if (settings.meet_meeting_id && !input.meetingId) {
    return {
      meetingId: settings.meet_meeting_id,
      url: meetingUrlFor(settings.meet_meeting_id),
      created: false,
    };
  }

  let meetingId = input.meetingId ?? null;
  let created = false;
  if (meetingId) {
    const { data: meeting, error } = await sbAdmin
      .from('workspace_meetings')
      .select('id')
      .eq('id', meetingId)
      .eq('ws_id', input.wsId)
      .maybeSingle();
    if (error) throw error;
    if (!meeting)
      throw new InvitationError('Meeting not found', 404, 'meeting_not_found');
  } else {
    const canHost = await input.canHostMeeting().catch(() => null);
    if (canHost === null)
      throw new InvitationError(
        'Failed to verify hosting entitlement',
        503,
        'MEET_HOSTING_UNVERIFIED'
      );
    if (!canHost)
      throw new InvitationError(
        'Hosting requires a verified Plus, Pro, Enterprise or Tuturuuu account',
        403,
        'MEET_CREATION_RESTRICTED'
      );
    const event = await input.decrypt(stored);
    const { data: meeting, error } = await sbAdmin
      .from('workspace_meetings')
      .insert({
        ws_id: input.wsId,
        // Meeting names are not encrypted, so never copy an encrypted title.
        name: stored.is_encrypted
          ? 'Meeting'
          : (event.title || 'Meeting').slice(0, 255),
        time: event.start_at,
        creator_id: input.actorUserId,
      })
      .select('id')
      .single();
    if (error) throw error;
    meetingId = meeting.id;
    created = true;
  }

  if (!meetingId)
    throw new InvitationError('Meeting not found', 404, 'meeting_not_found');
  const url = meetingUrlFor(meetingId);
  const { error: settingsError } = await sbAdmin
    .schema('private')
    .from('calendar_event_invitation_settings')
    .update({ meet_meeting_id: meetingId, conference_url: url })
    .eq('event_id', input.eventId);
  if (settingsError) throw settingsError;

  const metadata = schedulingMetadata(stored);
  if (!metadata || metadata.type === 'tuturuuu_meeting') {
    const { error: eventError } = await sbAdmin
      .from('workspace_calendar_events')
      .update({
        scheduling_metadata: {
          ...(metadata ?? {}),
          type: 'tuturuuu_meeting',
          meeting_id: meetingId,
          meeting_url: url,
        },
      })
      .eq('id', input.eventId)
      .eq('ws_id', input.wsId);
    if (eventError) throw eventError;
  }

  return { meetingId, url, created };
}

/** Remove the Meet link from an event. The room itself is kept. */
export async function unlinkEventMeeting(
  sbAdmin: TypedSupabaseClient,
  input: { wsId: string; eventId: string }
) {
  const stored = await loadInvitationEvent(sbAdmin, input.wsId, input.eventId);
  assertNativeInvitationEvent(stored);
  const { error } = await sbAdmin
    .schema('private')
    .from('calendar_event_invitation_settings')
    .update({ meet_meeting_id: null, conference_url: null })
    .eq('event_id', input.eventId);
  if (error) throw error;
  const metadata = schedulingMetadata(stored);
  if (metadata?.type === 'tuturuuu_meeting') {
    const { error: eventError } = await sbAdmin
      .from('workspace_calendar_events')
      .update({ scheduling_metadata: null })
      .eq('id', input.eventId)
      .eq('ws_id', input.wsId);
    if (eventError) throw eventError;
  }
}

/**
 * The linked task when the viewer may read it, otherwise null.
 *
 * The link row is stored without a workspace check, so the task is shown only
 * when the viewer can read the tasks of its own workspace, which may differ
 * from the event's. A failed lookup shows no task.
 */
async function loadVisibleTask(
  sbAdmin: TypedSupabaseClient,
  event: CalendarEventRow,
  viewerUserId: string
) {
  try {
    let taskId = event.task_id;
    if (!taskId) {
      const { data, error } = await sbAdmin
        .from('task_calendar_events')
        .select('task_id')
        .eq('event_id', event.id)
        .limit(1)
        .maybeSingle();
      if (error) return null;
      taskId = data?.task_id ?? null;
    }
    if (!taskId) return null;
    const { data: row, error } = await sbAdmin
      .from('tasks')
      .select('id, name, task_lists!inner(workspace_boards!inner(ws_id))')
      .eq('id', taskId)
      .maybeSingle();
    const data = row as unknown as {
      id: string;
      name: string;
      task_lists?: { workspace_boards?: { ws_id?: string | null } | null };
    } | null;
    const taskWsId = data?.task_lists?.workspace_boards?.ws_id;
    if (error || !data || !taskWsId) return null;
    return (await canReadWorkspaceTasks(sbAdmin, viewerUserId, taskWsId))
      ? { id: data.id, name: data.name }
      : null;
  } catch {
    return null;
  }
}

/** Task, meeting and conferencing links shown with an event. */
export async function loadEventLinks(
  sbAdmin: TypedSupabaseClient,
  input: {
    wsId: string;
    event: CalendarEventRow;
    meetMeetingId: string | null;
    viewerUserId: string;
  }
) {
  const metadata = schedulingMetadata(input.event);
  const meetingId =
    input.meetMeetingId ??
    (metadata?.type === 'tuturuuu_meeting' &&
    typeof metadata.meeting_id === 'string'
      ? metadata.meeting_id
      : null);

  const task = await loadVisibleTask(sbAdmin, input.event, input.viewerUserId);

  // Metadata is free-form JSON, so a malformed meeting id shows no link.
  let url: string | null = null;
  try {
    url = meetingId ? meetingUrlFor(meetingId) : null;
  } catch {
    url = null;
  }
  return {
    meeting: meetingId && url ? { id: meetingId, url } : null,
    task,
  };
}
