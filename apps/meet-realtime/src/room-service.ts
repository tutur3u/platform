import { applyTranscriptHostCommand } from '../../../packages/realtime/src/meet/room-transcript-host';
import { eventRoomAllowsOperation } from '../../../packages/realtime/src/meet/event-room-controls';
import {
  type MeetClassFeatures,
  meetClassFeatures,
} from '../../../packages/realtime/src/meet/class-features';
import {
  applyExternalClassRoom,
  MEET_EXTERNAL_CLASS_SCOPE,
} from '../../../packages/realtime/src/meet/external-class-room';
import type { MeetRoomFormsEnv } from '../../../packages/realtime/src/meet/room-forms';
import type { MeetRealtimeTokenPayload } from '../../../packages/realtime/src/meet/primitives';
import type { MeetRealtimeServerMessage } from '../../../packages/realtime/src/meet/messages';
import { createMeetRoomAccountAlias } from '../../../packages/realtime/src/meet/room-account-alias';
import type { MeetAccountAlias } from '../../../packages/realtime/src/meet/room-viewer-identity';
import {
  isMeetRoomAdmin,
  withMeetRoomAdmin,
} from '../../../packages/realtime/src/meet/room-admins';
import { applyRoomBoardAccess } from '../../../packages/realtime/src/meet/room-board-access';
import { applyRoomChatClear } from '../../../packages/realtime/src/meet/room-chat-history';
import { applyRoomClassroomTools } from '../../../packages/realtime/src/meet/room-classroom-tools';
import {
  applyMiraRoomConsent,
  fenceMiraRoomRequest,
  guardMeetTranscriptAllow,
} from '../../../packages/realtime/src/meet/room-mira-consent';
import { applyMiraAttendee } from '../../../packages/realtime/src/meet/room-mira-attendee';
import {
  applyRoomMiraVoice,
  isMeetRoomVoiceEnabled,
} from '../../../packages/realtime/src/meet/room-mira-voice';
import {
  passesMeetAiOperatorControls,
  type MeetAiGateEnv,
} from '../../../packages/realtime/src/meet/ai-workspace-gate';
import { MIRA_ROOM_DENIED } from '../../../packages/realtime/src/meet/room-mira-private';
import { routeSelfCapture } from '../../../packages/realtime/src/meet/room-self-capture-route';
import { applyMeetTranscriptConsent } from '../../../packages/realtime/src/meet/room-transcript-consent';
import {
  type RoomServiceResult,
  type RoomServiceState,
  roomService as applyRoomService,
} from '../../../packages/realtime/src/meet/room-service';
import {
  applyRoomUpskiiNative,
  createUpskiiNativeAdmission,
} from '../../../packages/realtime/src/meet/room-upskii-native';
export type { RoomServiceState };

/** The room's environment, plus the room ids that have an open socket. */
export type RoomServiceEnv = MeetRoomFormsEnv &
  MeetAiGateEnv & {
    connectedUsers?: ReadonlySet<string>;
    transcriptUsers?: ReadonlySet<string>;
    transcriptExpiresAt?: number;
    transcriptObservedAt?: number;
    upskiiNativeAdmission?: ReturnType<typeof createUpskiiNativeAdmission>;
    MEET_REALTIME_TOKEN_SECRET?: string;
    MEET_UPSKII_LIVE_ENABLED?: string;
    MEET_MIRA_ATTENDEE_ENABLED?: string;
    MEET_ROOM_VOICE_ENABLED?: string;
    MEET_MIRA_PROACTIVE_DISABLED?: string;
  };

const aliases = new Map<string, MeetAccountAlias>();
/** One cached alias per realtime secret, reused across service requests. */
function accountAliasFor(secret: string | undefined) {
  const key = secret?.trim();
  if (!key) return undefined;
  let alias = aliases.get(key);
  if (!alias) {
    alias = createMeetRoomAccountAlias(() => key);
    aliases.set(key, alias);
  }
  return alias;
}

export function roomService(
  state: RoomServiceState,
  signed: MeetRealtimeTokenPayload,
  input: unknown,
  features: MeetClassFeatures = meetClassFeatures(),
  formsEnv: RoomServiceEnv = {}
): RoomServiceResult {
  // Server calls act with the same room-admin role the room grants sockets.
  const token = withMeetRoomAdmin(state, signed);
  const action =
    input && typeof input === 'object' && 'action' in input
      ? input.action
      : null;
  if (action === 'room.admin.status')
    return { state, status: 200, body: { roomAdmin: isMeetRoomAdmin(token) } };
  if (typeof action === 'string' && !eventRoomAllowsOperation(token, action))
    return {
      state,
      status: 403,
      body: { error: 'event_room_feature_disabled' },
    };
  const externalClass = applyExternalClassRoom(
    state,
    token,
    input,
    formsEnv.connectedUsers ?? new Set(),
    features
  );
  if (externalClass) return externalClass;
  if (token.scopes.includes(MEET_EXTERNAL_CLASS_SCOPE)) {
    return { state, status: 403, body: { error: 'Forbidden' } };
  }
  // Room admins only; the room keeps the counts and who cleared it.
  const chatClear = applyRoomChatClear(state, token, input);
  if (chatClear) return chatClear;
  // The board check needs the live sockets, which only the room knows.
  const board = applyRoomBoardAccess(
    state,
    token,
    input,
    formsEnv.connectedUsers ?? new Set()
  );
  if (board) return board;
  const upskii = applyRoomUpskiiNative(
    state,
    token,
    input,
    formsEnv.connectedUsers ?? new Set(),
    formsEnv.upskiiNativeAdmission ?? (() => false),
    Date.now(),
    formsEnv.MEET_UPSKII_LIVE_ENABLED === 'true'
  );
  if (upskii) return upskii;
  if (
    input &&
    typeof input === 'object' &&
    'action' in input &&
    [
      // Room chat (@mira) is fenced below; room Live voice stays denied.
      'live.reserve',
      'live.audio',
      'live.transcript',
      'live.share',
      'live.share.audio',
    ].includes(String(input.action))
  )
    return { state, body: { error: MIRA_ROOM_DENIED }, status: 403 };
  // Per-speaker commands first; every other command settles the
  // per-speaker fence afterwards. The room env carries the flag bindings.
  return routeSelfCapture(
    state,
    token,
    input,
    formsEnv,
    (current) => roomCommands(current, token, input, features, formsEnv),
    Date.now(),
    formsEnv.transcriptUsers ?? formsEnv.connectedUsers
  );
}

/**
 * Sends a room service result's events: room-wide ones to every socket,
 * manager-only ones to the room's managers, and direct ones to one user.
 */
export function deliverRoomServiceResult(
  delivery: {
    broadcast: (messages: MeetRealtimeServerMessage[]) => void;
    sendToManagers: (messages: MeetRealtimeServerMessage[]) => void;
    sendToUser: (userId: string, messages: MeetRealtimeServerMessage[]) => void;
  },
  result: RoomServiceResult
) {
  delivery.broadcast(result.messages ?? []);
  delivery.sendToManagers(result.managerMessages ?? []);
  for (const { userId, message } of result.directMessages ?? [])
    delivery.sendToUser(userId, [message]);
}

export function roomServiceResponse(result: RoomServiceResult) {
  return Response.json(result.body, {
    status: result.status ?? 200,
    headers: {
      'Cache-Control': 'private, no-store',
      ...(result.retryAfterSeconds === undefined
        ? {}
        : { 'Retry-After': String(result.retryAfterSeconds) }),
    },
  });
}

function roomCommands(
  state: RoomServiceState,
  token: MeetRealtimeTokenPayload,
  input: unknown,
  features: MeetClassFeatures,
  formsEnv: RoomServiceEnv
): RoomServiceResult {
  // Views sent to viewers outside the workspace alias other people's ids.
  const accountAlias = accountAliasFor(formsEnv.MEET_REALTIME_TOKEN_SECRET);
  const classroom = applyRoomClassroomTools(
    state,
    token,
    input,
    Date.now(),
    accountAlias
  );
  if (classroom) return classroom;
  if (
    formsEnv.MEET_MIRA_ATTENDEE_ENABLED !== 'true' &&
    input &&
    typeof input === 'object' &&
    'action' in input &&
    input.action === 'mira.room.dispatch' &&
    'messageId' in input &&
    typeof input.messageId === 'string' &&
    state.aiRequests?.[input.messageId]?.miraAttendeeRevision !== undefined
  )
    return { state, status: 403, body: { error: 'MIRA_DEPLOYMENT_DISABLED' } };
  const hostConsent = applyTranscriptHostCommand(
    state,
    token,
    input,
    formsEnv.transcriptUsers ?? formsEnv.connectedUsers ?? new Set(),
    Date.now(),
    accountAlias
  );
  if (hostConsent) return hostConsent;
  const consent = applyMiraRoomConsent(
    state,
    token,
    input,
    Date.now(),
    formsEnv.transcriptUsers ?? formsEnv.connectedUsers
  );
  if (consent) return consent;
  const proactiveOff =
    formsEnv.MEET_MIRA_PROACTIVE_DISABLED?.trim().toLowerCase();
  const voice = applyRoomMiraVoice(
    state,
    token,
    input,
    isMeetRoomVoiceEnabled(formsEnv.MEET_ROOM_VOICE_ENABLED) &&
      passesMeetAiOperatorControls(token.wsId, formsEnv),
    formsEnv.connectedUsers ?? new Set(),
    Date.now(),
    !proactiveOff || proactiveOff === 'false' || proactiveOff === '0',
    formsEnv.transcriptUsers ?? new Set(),
    formsEnv.transcriptExpiresAt ?? 0
  );
  if (voice) return voice;
  // A transcript Allow needs the participant's own room Mira choice on.
  const refused = guardMeetTranscriptAllow(state, token, input);
  if (refused) return refused;
  const transcript = applyMeetTranscriptConsent(
    state,
    token,
    input,
    formsEnv.transcriptObservedAt ?? Date.now(),
    formsEnv.transcriptUsers ?? formsEnv.connectedUsers,
    formsEnv.transcriptExpiresAt
  );
  if (transcript) return transcript;
  return applyMiraAttendee(
    state,
    token,
    input,
    formsEnv.MEET_MIRA_ATTENDEE_ENABLED === 'true',
    () =>
      fenceMiraRoomRequest(state, token, input, () =>
        applyRoomService(state, token, input, features, {
          ...formsEnv,
          accountAlias,
        })
      )
  );
}
