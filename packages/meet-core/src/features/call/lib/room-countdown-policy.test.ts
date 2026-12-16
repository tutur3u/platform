import { describe, expect, it } from 'vitest';
import {
  countdownState,
  formatMeetingLimitDuration,
  nextRoomCountdownAnnouncement,
  ROOM_COUNTDOWN_CRITICAL_THRESHOLD_MS,
  ROOM_COUNTDOWN_REVEAL_THRESHOLD_MS,
  ROOM_COUNTDOWN_REVEAL_THRESHOLD_SECONDS,
  ROOM_COUNTDOWN_WARNING_THRESHOLD_MS,
  type RoomCountdownAnnouncement,
  resolveRoomCountdownState,
  shouldShowMeetingUpgradeHint,
} from './room-countdown-policy';

describe('room-countdown-policy', () => {
  const base = Date.parse('2026-12-16T10:00:00.000Z');

  it('uses one shared 60-minute reveal threshold and keeps 60:00 hidden while 59:59 is visible', () => {
    expect(ROOM_COUNTDOWN_REVEAL_THRESHOLD_SECONDS).toBe(3600);
    expect(ROOM_COUNTDOWN_REVEAL_THRESHOLD_MS).toBe(3_600_000);

    // Exact 60:00 -> hidden
    const at60 = resolveRoomCountdownState(
      base + ROOM_COUNTDOWN_REVEAL_THRESHOLD_MS,
      base,
      base
    );
    expect(at60.kind).toBe('hidden');
    if (at60.kind === 'hidden') {
      expect(at60.remainingSeconds).toBe(3600);
    }

    // 59:59.5 rounds up to 60:00 -> stays hidden so 1:00:00 never flashes
    const at59595 = resolveRoomCountdownState(
      base + ROOM_COUNTDOWN_REVEAL_THRESHOLD_MS - 500,
      base,
      base
    );
    expect(at59595.kind).toBe('hidden');

    // Exact 59:59 -> visible (normal)
    const at5959 = resolveRoomCountdownState(
      base + ROOM_COUNTDOWN_REVEAL_THRESHOLD_MS - 1000,
      base,
      base
    );
    expect(at5959).toMatchObject({
      kind: 'visible',
      remainingSeconds: 3599,
      urgency: 'normal',
    });
  });

  it('returns unlimited when deadline is absent or non-finite', () => {
    expect(resolveRoomCountdownState(undefined, base, base)).toEqual({
      kind: 'unlimited',
    });
    expect(resolveRoomCountdownState(null, base, base)).toEqual({
      kind: 'unlimited',
    });
    expect(resolveRoomCountdownState(Number.NaN, base, base)).toEqual({
      kind: 'unlimited',
    });
  });

  it('transitions urgency cleanly across normal, 5-minute warning, and 1-minute critical', () => {
    expect(
      resolveRoomCountdownState(
        base + ROOM_COUNTDOWN_WARNING_THRESHOLD_MS + 1000,
        base,
        base
      )
    ).toMatchObject({ kind: 'visible', urgency: 'normal' });

    expect(
      resolveRoomCountdownState(
        base + ROOM_COUNTDOWN_WARNING_THRESHOLD_MS,
        base,
        base
      )
    ).toMatchObject({ kind: 'visible', urgency: 'warning' });

    expect(
      resolveRoomCountdownState(
        base + ROOM_COUNTDOWN_CRITICAL_THRESHOLD_MS + 1000,
        base,
        base
      )
    ).toMatchObject({ kind: 'visible', urgency: 'warning' });

    expect(
      resolveRoomCountdownState(
        base + ROOM_COUNTDOWN_CRITICAL_THRESHOLD_MS,
        base,
        base
      )
    ).toMatchObject({ kind: 'visible', urgency: 'critical' });

    expect(resolveRoomCountdownState(base - 5000, base, base)).toMatchObject({
      kind: 'visible',
      remainingMs: 0,
      remainingSeconds: 0,
      fraction: 0,
      urgency: 'critical',
    });
  });

  it('emits polite announcements once on reveal, 5-minute warning, and 1-minute critical transitions', () => {
    const announced = new Set<RoomCountdownAnnouncement>();
    const hidden = resolveRoomCountdownState(base + 3_600_000, base, base);
    const normal = resolveRoomCountdownState(base + 3_599_000, base, base);
    const warning = resolveRoomCountdownState(base + 300_000, base, base);
    const critical = resolveRoomCountdownState(base + 60_000, base, base);

    expect(nextRoomCountdownAnnouncement(null, hidden, announced)).toBeNull();
    expect(nextRoomCountdownAnnouncement(null, normal, announced)).toBeNull();
    // Joining when already in warning/critical announces the active urgency once.
    expect(nextRoomCountdownAnnouncement(null, warning, new Set())).toBe(
      'warning'
    );
    expect(nextRoomCountdownAnnouncement(null, critical, new Set())).toBe(
      'critical'
    );
    expect(nextRoomCountdownAnnouncement(hidden, normal, announced)).toBe(
      'revealed'
    );
    announced.add('revealed');
    expect(nextRoomCountdownAnnouncement(hidden, normal, announced)).toBeNull();

    expect(nextRoomCountdownAnnouncement(normal, warning, announced)).toBe(
      'warning'
    );
    announced.add('warning');
    expect(
      nextRoomCountdownAnnouncement(warning, warning, announced)
    ).toBeNull();

    expect(nextRoomCountdownAnnouncement(warning, critical, announced)).toBe(
      'critical'
    );
    announced.add('critical');
    expect(
      nextRoomCountdownAnnouncement(critical, critical, announced)
    ).toBeNull();
  });

  it('clamps legacy countdownState fraction between 0 and 1', () => {
    expect(countdownState(10_000, 0, 2500)).toEqual({
      remaining: 7500,
      fraction: 0.75,
    });
    expect(countdownState(10_000, 0, 12_000)).toEqual({
      remaining: 0,
      fraction: 0,
    });
    expect(countdownState(10_000, 0, -500)).toEqual({
      remaining: 10_500,
      fraction: 1,
    });
  });

  it('formats server-provided meeting duration limits and upgrade hint relevance', () => {
    expect(formatMeetingLimitDuration(7200)).toEqual({
      unit: 'hours',
      value: 2,
    });
    expect(formatMeetingLimitDuration(36_000)).toEqual({
      unit: 'hours',
      value: 10,
    });
    expect(formatMeetingLimitDuration(86_400)).toEqual({
      unit: 'days',
      value: 1,
    });
    expect(formatMeetingLimitDuration(7 * 86_400)).toEqual({
      unit: 'days',
      value: 7,
    });
    expect(formatMeetingLimitDuration(2700)).toEqual({
      unit: 'minutes',
      value: 45,
    });
    expect(formatMeetingLimitDuration(0)).toBeNull();
    expect(formatMeetingLimitDuration(null)).toBeNull();

    expect(shouldShowMeetingUpgradeHint('FREE')).toBe(true);
    expect(shouldShowMeetingUpgradeHint('PLUS')).toBe(false);
    expect(shouldShowMeetingUpgradeHint('PRO')).toBe(false);
    expect(shouldShowMeetingUpgradeHint('ENTERPRISE')).toBe(false);
    expect(shouldShowMeetingUpgradeHint(null)).toBe(false);
  });
});
