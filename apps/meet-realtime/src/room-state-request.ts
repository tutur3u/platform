import {
  applyMeetRoomSettings,
  type MeetRealtimeServerMessage,
  type MeetRealtimeTokenPayload,
  type MeetRoomOutcome,
  meetRoomStateView,
} from '../../../packages/realtime/src/meet';
import { meetClassFeatures } from '../../../packages/realtime/src/meet/class-features';
import { admitWaitingSignedIn } from '../../../packages/realtime/src/meet/room-admission-decide';
import {
  expireRoomBudget,
  roomParticipantMaximum,
} from '../../../packages/realtime/src/meet/room-budget';
import type { MeetWorkspaceRoomDefaults } from '../../../packages/realtime/src/meet/room-defaults-schema';
import type { MeetRoomSettingLimits } from '../../../packages/realtime/src/meet/room-options';
import { canEnableMeetClassViewers } from '../../../packages/realtime/src/meet/permissions';
import { resolveRoomSettingsPatch } from '../../../packages/realtime/src/meet/room-settings-gate';
import { roomDefaults } from './room-defaults';
import type { MeetRoomEnv } from './room-env';
import type { RoomServiceState } from './room-service';

/**
 * The room as this token may see it. A host token that carries workspace
 * defaults reads the settings the room would hold after a join, so a room
 * nobody has entered shows its real settings. Nothing is stored.
 */
function roomStateView(
  snapshot: RoomServiceState,
  token: MeetRealtimeTokenPayload,
  env: MeetRoomEnv
) {
  if (token.role !== 'host' || !token.roomDefaults)
    return meetRoomStateView(snapshot, token);
  const { state } = roomDefaults(
    snapshot,
    token,
    env,
    new Date().toISOString()
  );
  return meetRoomStateView(state, token);
}

/** What a host may set. It is only as complete as the limits in the token. */
function settingLimits(
  snapshot: RoomServiceState,
  token: MeetRealtimeTokenPayload
) {
  if (token.role !== 'host') return {};
  const maximum = roomParticipantMaximum(snapshot.budget, token);
  const limits: MeetRoomSettingLimits = {
    ...(maximum ? { maxParticipants: maximum } : {}),
    viewersByDefault: canEnableMeetClassViewers(token),
  };
  return { limits };
}

/** Sends everything a room change says: to all, to managers and to one person. */
export function deliverRoomOutcome(
  delivery: {
    broadcast: (messages: MeetRealtimeServerMessage[]) => void;
    sendToManagers: (messages: MeetRealtimeServerMessage[]) => void;
    sendToUser: (userId: string, messages: MeetRealtimeServerMessage[]) => void;
    disconnect: (userIds: string[]) => void;
  },
  result: MeetRoomOutcome
) {
  delivery.broadcast(result.broadcast);
  delivery.sendToManagers(result.toManagers);
  for (const { userId, message } of result.direct)
    delivery.sendToUser(userId, [message]);
  delivery.disconnect(result.disconnect);
}

export async function handleMeetRoomState(
  request: Request,
  url: URL,
  token: MeetRealtimeTokenPayload,
  env: MeetRoomEnv,
  state: {
    read: () => RoomServiceState;
    commit: (updated: MeetRoomOutcome) => Promise<void>;
    /** Like `commit`, for a change that also let waiting people in. */
    admit: (updated: MeetRoomOutcome) => Promise<void>;
  }
) {
  const headers = { 'Cache-Control': 'private, no-store' };
  if (request.method === 'GET' && url.searchParams.get('eventAudit') === '1') {
    if (token.role !== 'host' || !token.eventHost)
      return new Response(null, { status: 403 });
    const snapshot = state.read();
    return Response.json(
      {
        activations: snapshot.eventActivationAudit ?? [],
        admissions: snapshot.eventAdmissionAudit ?? [],
      },
      { headers }
    );
  }
  if (request.method === 'PATCH') {
    const patch: unknown = await request.json().catch(() => null);
    const current = state.read();
    const settings = resolveRoomSettingsPatch(
      patch,
      current.settings,
      token,
      env,
      current.budget
    );
    if (settings instanceof Response) return settings;
    const now = new Date().toISOString();
    const updated = applyMeetRoomSettings(
      current,
      settings,
      token,
      now,
      patch as MeetWorkspaceRoomDefaults
    );
    // As in the call, turning the lobby off also admits the people who wait,
    // unless the meeting's time is up and the room is about to end.
    const features = meetClassFeatures(env);
    const admitted =
      settings.skipLobby &&
      !current.settings?.skipLobby &&
      !expireRoomBudget(current, Date.parse(now), features)
        ? admitWaitingSignedIn(updated, token, now, features)
        : updated;
    await (admitted === updated
      ? state.commit(updated)
      : state.admit(admitted));
  }
  return Response.json(
    {
      ...roomStateView(state.read(), token, env),
      ...settingLimits(state.read(), token),
    },
    { headers }
  );
}
