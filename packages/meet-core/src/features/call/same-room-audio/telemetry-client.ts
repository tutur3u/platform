import {
  MEET_SAME_ROOM_TELEMETRY_MAX_DELTA,
  type MeetSameRoomClientErrorCategory,
  type MeetSameRoomTelemetryDelta,
} from '@tuturuuu/realtime/meet';

/** Maps raw command/client failure codes into a closed, privacy-safe category set. */
export function classifySameRoomClientError(
  rawReason: string
): MeetSameRoomClientErrorCategory {
  switch (rawReason) {
    case 'invalid_code':
      return 'invalid_code';
    case 'same_room_rate_limited':
      return 'rate_limited';
    case 'same_room_group_limit':
    case 'same_room_member_limit':
      return 'limit_reached';
    case 'same_room_audio_disabled':
      return 'disabled';
    case 'same_room_audio_staff_only':
      return 'staff_only';
    case 'signaling_closed':
    case 'signaling_timeout':
      return 'signaling_error';
    case 'same_room_join_failed':
      return 'join_failed';
    case 'same_room_leave_failed':
      return 'leave_failed';
    case 'same_room_primary_failed':
      return 'claim_primary_failed';
    case 'mute_enforce_failed':
      return 'mute_enforce_failed';
    default:
      return 'other';
  }
}

function clampIncrement(current: number, delta: number) {
  return Math.min(MEET_SAME_ROOM_TELEMETRY_MAX_DELTA, current + delta);
}

/**
 * Buffers bounded, privacy-safe client telemetry counters between 10 s flushes.
 * Never holds user IDs, group codes, error messages, or audio data.
 */
export function createSameRoomTelemetryAccumulator() {
  let overlapGrouped = 0;
  let overlapUngrouped = 0;
  let mutePolicyConflicts = 0;
  let clientErrors: Partial<Record<MeetSameRoomClientErrorCategory, number>> =
    {};

  return {
    recordOverlap(grouped: boolean) {
      if (grouped) {
        overlapGrouped = clampIncrement(overlapGrouped, 1);
      } else {
        overlapUngrouped = clampIncrement(overlapUngrouped, 1);
      }
    },
    recordMutePolicyConflict() {
      mutePolicyConflicts = clampIncrement(mutePolicyConflicts, 1);
    },
    recordClientError(rawReason: string) {
      const category = classifySameRoomClientError(rawReason);
      clientErrors[category] = clampIncrement(clientErrors[category] ?? 0, 1);
    },
    hasPending() {
      return (
        overlapGrouped > 0 ||
        overlapUngrouped > 0 ||
        mutePolicyConflicts > 0 ||
        Object.keys(clientErrors).length > 0
      );
    },
    take(): MeetSameRoomTelemetryDelta | null {
      const hasErrors = Object.keys(clientErrors).length > 0;
      if (
        overlapGrouped === 0 &&
        overlapUngrouped === 0 &&
        mutePolicyConflicts === 0 &&
        !hasErrors
      ) {
        return null;
      }
      const delta: MeetSameRoomTelemetryDelta = {
        ...(overlapGrouped > 0 ? { overlapGrouped } : {}),
        ...(overlapUngrouped > 0 ? { overlapUngrouped } : {}),
        ...(mutePolicyConflicts > 0 ? { mutePolicyConflicts } : {}),
        ...(hasErrors ? { clientErrors: { ...clientErrors } } : {}),
      };
      overlapGrouped = 0;
      overlapUngrouped = 0;
      mutePolicyConflicts = 0;
      clientErrors = {};
      return delta;
    },
    reset() {
      overlapGrouped = 0;
      overlapUngrouped = 0;
      mutePolicyConflicts = 0;
      clientErrors = {};
    },
  };
}
