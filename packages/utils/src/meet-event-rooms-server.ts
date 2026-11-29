import 'server-only';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { Database } from '@tuturuuu/types';
import {
  eventRoomEnabled,
  eventRoomRow,
  eventRoomWriteResult,
} from './meet-event-room-contract';

export async function readMeetEventRooms(
  args: Database['private']['Functions']['meet_event_rooms_read']['Args']
) {
  const db = await createAdminClient({ noCookie: true });
  const { data, error } = await db
    .schema('private')
    .rpc('meet_event_rooms_read', args)
    .abortSignal(AbortSignal.timeout(3000));
  if (error) throw new Error('Event room lookup unavailable');
  return data;
}

export async function readMeetEventRoomForCall(meetingId: string) {
  const db = await createAdminClient({ noCookie: true });
  const { data, error } = await db
    .schema('private')
    .rpc('meet_event_rooms_read', { p_meeting_id: meetingId })
    .abortSignal(AbortSignal.timeout(3000));
  if (!error) return eventRoomRow.nullable().parse(data);
  if (error.code === 'PGRST202') {
    const marker = await db
      .from('workspace_meetings')
      .select('is_event_room')
      .eq('id', meetingId)
      .abortSignal(AbortSignal.timeout(3000))
      .maybeSingle();
    if (!marker.error && !marker.data?.is_event_room) return null;
    if (
      marker.error?.code === '42703' &&
      !eventRoomEnabled(process.env.MEET_EVENT_ROOMS_ENABLED)
    )
      return null;
  }
  throw new Error('Event room lookup unavailable');
}

export async function writeMeetEventRoom(
  args: Database['private']['Functions']['meet_event_rooms_write']['Args']
) {
  const db = await createAdminClient({ noCookie: true });
  const { data, error } = await db
    .schema('private')
    .rpc('meet_event_rooms_write', args)
    .abortSignal(AbortSignal.timeout(5000));
  if (error) throw new Error('Event room mutation unavailable');
  return eventRoomWriteResult.parse(data);
}
