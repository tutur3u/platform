import { MEET_SAME_ROOM_TELEMETRY_MAX_DELTA } from '@tuturuuu/realtime/meet';
import { describe, expect, it } from 'vitest';
import {
  classifySameRoomClientError,
  createSameRoomTelemetryAccumulator,
} from './telemetry-client';

describe('same-room audio client telemetry accumulator', () => {
  it('maps raw errors strictly to allowlisted privacy-safe categories', () => {
    expect(classifySameRoomClientError('invalid_code')).toBe('invalid_code');
    expect(classifySameRoomClientError('same_room_rate_limited')).toBe(
      'rate_limited'
    );
    expect(classifySameRoomClientError('same_room_group_limit')).toBe(
      'limit_reached'
    );
    expect(classifySameRoomClientError('same_room_audio_disabled')).toBe(
      'disabled'
    );
    expect(classifySameRoomClientError('same_room_audio_staff_only')).toBe(
      'staff_only'
    );
    expect(classifySameRoomClientError('signaling_closed')).toBe(
      'signaling_error'
    );
    expect(classifySameRoomClientError('mute_enforce_failed')).toBe(
      'mute_enforce_failed'
    );
    expect(
      classifySameRoomClientError('TypeError: something with secret ROOM42')
    ).toBe('other');
  });

  it('accumulates bounded deltas, returns null when empty, and resets on take', () => {
    const acc = createSameRoomTelemetryAccumulator();
    expect(acc.hasPending()).toBe(false);
    expect(acc.take()).toBeNull();

    acc.recordOverlap(true);
    acc.recordOverlap(false);
    acc.recordOverlap(false);
    acc.recordMutePolicyConflict();
    acc.recordClientError('same_room_rate_limited');
    acc.recordClientError('unexpected_error_with_user_name');

    expect(acc.hasPending()).toBe(true);
    expect(acc.take()).toEqual({
      overlapGrouped: 1,
      overlapUngrouped: 2,
      mutePolicyConflicts: 1,
      clientErrors: {
        rate_limited: 1,
        other: 1,
      },
    });
    expect(acc.hasPending()).toBe(false);
    expect(acc.take()).toBeNull();

    for (let i = 0; i < MEET_SAME_ROOM_TELEMETRY_MAX_DELTA + 10; i++) {
      acc.recordMutePolicyConflict();
    }
    expect(acc.take()).toEqual({
      mutePolicyConflicts: MEET_SAME_ROOM_TELEMETRY_MAX_DELTA,
    });
  });
});
