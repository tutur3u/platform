import 'server-only';
import { meetRealtimeServiceHeaders } from '../../call/lib/realtime-service-headers';
import type { EventRoomRow } from '@tuturuuu/utils/meet-event-room-contract';
import { readMeetEventRoomForCall } from '@tuturuuu/utils/meet-event-rooms-server';
import { getMeetCallSession } from '@tuturuuu/meet-core/features/call/lib/call-session';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { isMeetingNotesAdmin } from './notes-admin';
import { readMeetTranscriptionAvailability } from './transcription-availability';

/** Read-only, signed room policy lookup. No room is joined and no media is opened. */
export async function readMeetingRoomPolicy(
  input: {
    meetingId: string;
    wsId: string;
    userId: string;
    isHost?: boolean;
    eventRoom?: EventRoomRow | null;
    scenarioRoom?: boolean;
  },
  settings?: {
    shareNotes?: boolean;
    shareNotesAfterMeeting?: boolean;
    publicLinkPreview?: boolean;
  }
) {
  const eventRoom =
    settings && input.eventRoom === undefined
      ? await readMeetEventRoomForCall(input.meetingId)
      : input.eventRoom;
  if (eventRoom && eventRoom.ws_id !== input.wsId)
    throw new Error('meet_room_policy_unavailable');

  const enablesSharing =
    settings?.shareNotes === true || settings?.shareNotesAfterMeeting === true;
  const session = await getMeetCallSession({
    ...input,
    eventRoom,
    readRoomState: !settings,
    authorizeNotesSharing:
      enablesSharing &&
      (await readMeetTranscriptionAvailability(input.wsId)).available,
    displayName: 'Participant',
    isHost: input.isHost ?? false,
    admission: 'lobby',
  });
  const endpoint = new URL(session.realtimeUrl);
  endpoint.protocol = endpoint.protocol === 'wss:' ? 'https:' : 'http:';
  endpoint.pathname = '/room-state';
  endpoint.search = '';
  const response = await fetch(endpoint, {
    cache: 'no-store',
    method: settings ? 'PATCH' : 'GET',
    body: settings ? JSON.stringify(settings) : undefined,
    headers: meetRealtimeServiceHeaders(session.token),
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error('meet_room_policy_unavailable');
  const policy = (await response.json()) as {
    canReadNotes: boolean;
    /** Host, or an approved account while the host shares recordings. */
    canReadRecordings?: boolean;
    /** Shared, and the host has not removed or denied this account. */
    memberCanReadRecordings?: boolean;
    ended: boolean;
    lifecycleVersion?: number;
    settings?: {
      shareNotes?: boolean;
      shareNotesAfterMeeting?: boolean;
      publicLinkPreview?: boolean;
    };
  };
  // Sharing only narrows participant access; it never gates workspace admins.
  if (settings || policy.canReadNotes || input.isHost) return policy;
  try {
    const canRead = await isMeetingNotesAdmin({
      supabase: await createAdminClient({ noCookie: true }),
      wsId: input.wsId,
      userId: input.userId,
    });
    return canRead ? { ...policy, canReadNotes: true } : policy;
  } catch {
    return policy;
  }
}

export async function canReadSharedMeetingNotes(input: {
  meetingId: string;
  wsId: string;
  userId: string;
}) {
  const eventRoom = await readMeetEventRoomForCall(input.meetingId);
  if (eventRoom && eventRoom.ws_id !== input.wsId) return false;
  return (
    (await readMeetingRoomPolicy({ ...input, eventRoom })).canReadNotes === true
  );
}
