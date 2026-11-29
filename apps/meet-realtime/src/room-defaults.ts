import { isMeetAiEnabledForWorkspace } from '../../../packages/realtime/src/meet/ai-workspace-gate';
import type { MeetRealtimeTokenPayload } from '../../../packages/realtime/src/meet/primitives';
import { applyWorkspaceRoomDefaults } from '../../../packages/realtime/src/meet/room-workspace-defaults';
import type { MeetRoomEnv } from './room-env';
import type { RoomServiceState } from './room-service';

/**
 * Applies a workspace defaults revision the room has not seen yet, carried by
 * the connecting token. Note-sharing presets follow the same Meet AI gate as
 * a host write; the caller announces `broadcast` and persists the state.
 */
export function roomDefaults(
  snapshot: RoomServiceState,
  token: MeetRealtimeTokenPayload,
  env: MeetRoomEnv,
  now: string
) {
  return applyWorkspaceRoomDefaults(
    snapshot,
    token,
    isMeetAiEnabledForWorkspace(token.wsId, env),
    now
  );
}
