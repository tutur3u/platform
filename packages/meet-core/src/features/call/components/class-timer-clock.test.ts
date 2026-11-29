import { describe, expect, it } from 'vitest';
import { classTimerLeftPercent, classTimerUrgency } from './class-timer-clock';

const urgency = (remaining: number, durationMs = 300_000, ended = false) =>
  classTimerUrgency({ status: 'running', remaining, durationMs, ended });

describe('classTimerUrgency', () => {
  it('warns in the last minute and turns critical in the last ten seconds', () => {
    expect(urgency(60_001)).toBe('calm');
    expect(urgency(60_000)).toBe('warning');
    expect(urgency(10_001)).toBe('warning');
    expect(urgency(10_000)).toBe('critical');
    expect(urgency(0, 300_000, true)).toBe('ended');
  });

  it('warns for the last fifth of a short timer', () => {
    expect(urgency(12_001, 60_000)).toBe('calm');
    expect(urgency(12_000, 60_000)).toBe('warning');
  });

  it('keeps a paused timer paused, whatever is left', () => {
    expect(
      classTimerUrgency({
        status: 'paused',
        remaining: 5_000,
        durationMs: 60_000,
        ended: false,
      })
    ).toBe('paused');
  });

  it('reports the share left within 0 to 100', () => {
    expect(classTimerLeftPercent(30_000, 60_000)).toBe(50);
    expect(classTimerLeftPercent(90_000, 60_000)).toBe(100);
    expect(classTimerLeftPercent(10, 0)).toBe(0);
  });
});
