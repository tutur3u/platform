import { describe, expect, it } from 'vitest';
import { applyClassTimerCommand, classTimerSoundsOn } from './class-timer';
import { verifyMeetServiceCredential } from './service-credential';
import { signMeetServiceCredential } from './service-credential';

const NOW = '2026-12-04T12:00:00.000Z';
const LATER = '2026-12-04T12:00:10.000Z';
const host = { userId: 'host', role: 'host' as const, scopes: [] };
const speaker = { userId: 'speaker', role: 'speaker' as const, scopes: [] };

function started(sounds?: boolean) {
  const result = applyClassTimerCommand(
    null,
    { action: 'start', durationMs: 60_000, sounds },
    host,
    NOW
  );
  if (!result.ok || !result.timer) throw new Error('start failed');
  return result.timer;
}

describe('class timer sounds', () => {
  it('starts with sounds on unless the host turned them off', () => {
    expect(started().sounds).toBe(true);
    expect(started(true).sounds).toBe(true);
    expect(started(false).sounds).toBe(false);
  });

  it('treats a timer without the flag as sounding', () => {
    expect(classTimerSoundsOn({})).toBe(true);
    expect(classTimerSoundsOn({ sounds: false })).toBe(false);
  });

  it('lets the host switch sounds mid-run without a new run or update time', () => {
    const timer = started();
    const result = applyClassTimerCommand(
      timer,
      { action: 'sounds', sounds: false },
      host,
      LATER
    );
    expect(result.ok).toBe(true);
    if (!result.ok || !result.timer) return;
    expect(result.timer.sounds).toBe(false);
    expect(result.timer.id).toBe(timer.id);
    expect(result.timer.updatedAt).toBe(timer.updatedAt);
    const again = applyClassTimerCommand(
      result.timer,
      { action: 'sounds', sounds: false },
      host,
      LATER
    );
    expect(again.ok && again.timer).toBe(result.timer);
  });

  it('keeps the sounds switch with the host', () => {
    expect(
      applyClassTimerCommand(
        started(),
        { action: 'sounds', sounds: false },
        speaker,
        LATER
      )
    ).toEqual({ ok: false, error: 'permission_denied' });
  });

  it('ignores a sounds command without a timer or a value', () => {
    expect(
      applyClassTimerCommand(
        null,
        { action: 'sounds', sounds: true },
        host,
        NOW
      )
    ).toEqual({ ok: true, timer: null });
    const timer = started();
    const result = applyClassTimerCommand(
      timer,
      { action: 'sounds' },
      host,
      NOW
    );
    expect(result.ok && result.timer).toBe(timer);
  });

  it('accepts the sounds action and flag on a class timer credential', () => {
    const secret = 'test-secret-value-for-class-timer-sounds';
    const base = {
      aud: 'meet-service' as const,
      purpose: 'class-timer' as const,
      roomId: 'ws:meeting',
      exp: Math.floor(Date.now() / 1000) + 60,
      actorUserId: 'host',
      actorRole: 'host' as const,
    };
    const ok = signMeetServiceCredential(
      { ...base, action: 'sounds', sounds: false },
      secret
    );
    expect(verifyMeetServiceCredential(ok, secret)?.sounds).toBe(false);
    const bad = signMeetServiceCredential(
      { ...base, action: 'start', sounds: 'no' as unknown as boolean },
      secret
    );
    expect(verifyMeetServiceCredential(bad, secret)).toBeNull();
  });
});
