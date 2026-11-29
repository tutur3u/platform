import 'server-only';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { Database } from '@tuturuuu/types';
import { eventRoomRow, eventRoomWriteResult } from './meet-event-room-contract';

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
  return eventRoomRow
    .nullable()
    .parse(await readMeetEventRooms({ p_meeting_id: meetingId }));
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
