import 'server-only';
import type { MeetRoomSettingLimits } from '@tuturuuu/realtime/meet';
import { meetRealtimeServiceHeaders } from '../../call/lib/realtime-service-headers';
import type { EventRoomRow } from '@tuturuuu/utils/meet-event-room-contract';
import { readMeetEventRoomForCall } from '@tuturuuu/utils/meet-event-rooms-server';
import { getMeetCallSession } from '@tuturuuu/meet-core/features/call/lib/call-session';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import {
  getScenarioSessionMode,
  type ScenarioSessionMode,
} from '../../../scenario/session';
import {
  applyScenarioSharingPolicy,
  assertScenarioSharingChange,
  hostOnlyNotes,
  type ScenarioSharingScope,
  type ScenarioSharingSettings,
} from '../../../scenario/sharing-policy';
import { isMeetingNotesAdmin } from './notes-admin';
import { readMeetTranscriptionAvailability } from './transcription-availability';

/** The room answered a policy request with a refusal or a failure. */
export class MeetingRoomPolicyError extends Error {
  constructor(readonly status: number) {
    super('meet_room_policy_unavailable');
  }
}

/**
 * Read-only, signed room policy lookup. No room is joined and no media is opened.
 * This is the only server reader of the room's sharing and preview flags.
 * A scenario session keeps sharing and the public preview off: writes that turn
 * them on are refused, and reads report them off. Pass `scenarioSessionMode`
 * when the caller already read it; otherwise it is read here. A failed lookup
 * reads the flags as off, gives notes to the host only, and refuses turning
 * sharing on.
 * `withDefaults` reads the settings with the workspace defaults and plan limits
 * a join would apply, which costs the lookups a join makes. Only then are
 * `limits` complete, and an unreadable default fails the read.
 */
export async function readMeetingRoomPolicy(
  {
    scenarioSessionMode,
    withDefaults = false,
    ...input
  }: {
    meetingId: string;
    wsId: string;
    userId: string;
    isHost?: boolean;
    eventRoom?: EventRoomRow | null;
    scenarioSessionMode?: ScenarioSessionMode | null;
    withDefaults?: boolean;
    /** The host's meeting length, for a write that may admit the first person. */
    maxRoomDurationSeconds?: number;
  },
  settings?: ScenarioSharingSettings
) {
  const mode: ScenarioSharingScope =
    scenarioSessionMode === undefined
      ? await getScenarioSessionMode(input.meetingId).catch(
          () => 'unknown' as const
        )
      : scenarioSessionMode;
  assertScenarioSharingChange(mode, settings);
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
    readRoomState: !settings && !withDefaults,
    requireRoomDefaults: withDefaults,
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
  if (!response.ok) throw new MeetingRoomPolicyError(response.status);
  const stored = (await response.json()) as {
    canReadNotes: boolean;
    /** Host, or an approved account while the host shares recordings. */
    canReadRecordings?: boolean;
    /** Shared, and the host has not removed or denied this account. */
    memberCanReadRecordings?: boolean;
    ended: boolean;
    lifecycleVersion?: number;
    limits?: MeetRoomSettingLimits;
    settings?: ScenarioSharingSettings;
  };
  const isHost = input.isHost ?? false;
  const policy = applyScenarioSharingPolicy(stored, mode, isHost);
  if (hostOnlyNotes(mode) && !isHost) return policy;
  // Sharing only narrows participant access; it never gates workspace admins.
  if (settings || policy.canReadNotes || isHost) return policy;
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
  scenarioSessionMode?: ScenarioSessionMode | null;
}) {
  const eventRoom = await readMeetEventRoomForCall(input.meetingId);
  if (eventRoom && eventRoom.ws_id !== input.wsId) return false;
  return (
    (await readMeetingRoomPolicy({ ...input, eventRoom })).canReadNotes === true
  );
}
