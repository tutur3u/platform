import { passesMeetAiOperatorControls } from '../../../packages/realtime/src/meet/ai-workspace-gate';
import { meetClassFeatures } from '../../../packages/realtime/src/meet/class-features';
import { gateRoomActivities } from '../../../packages/realtime/src/meet/room-activities';
import type { MeetRealtimeTokenPayload } from '../../../packages/realtime/src/meet/primitives';
import { applyWorkspaceRoomDefaults } from '../../../packages/realtime/src/meet/room-workspace-defaults';
import type { MeetRoomEnv } from './room-env';
import type { RoomServiceState } from './room-service';

/**
 * Applies a workspace defaults revision the room has not seen yet, carried by
 * the connecting token, and records whether live activities are on for the
 * room before anyone is admitted. Note-sharing presets follow the same Meet
 * AI gate as a host write; the caller announces `broadcast` and persists the
 * state.
 */
export function roomDefaults(
  snapshot: RoomServiceState,
  token: MeetRealtimeTokenPayload,
  env: MeetRoomEnv,
  now: string
) {
  const applied = applyWorkspaceRoomDefaults(
    snapshot,
    token,
    (token.roomDefaults?.notesSharingUntil ?? 0) > Date.parse(now) / 1000 &&
      passesMeetAiOperatorControls(token.wsId, env),
    now
  );
  const state = gateRoomActivities(
    applied.state,
    token,
    meetClassFeatures(env)
  );
  return state === applied.state ? applied : { ...applied, state };
}
