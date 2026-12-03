import { describe, expect, it, vi } from 'vitest';
import {
  CUE_PEAK_GAIN,
  CUE_TONES,
  cueDurationSeconds,
  playCueTone,
  renderCueSamples,
} from './call-sound-tones';
import { CALL_SOUND_CUES } from './call-sounds';

describe('cue tones', () => {
  it('keeps every cue short, gentle and distinct', () => {
    const signatures = new Set<string>();
    for (const cue of CALL_SOUND_CUES) {
      expect(cueDurationSeconds(cue)).toBeLessThanOrEqual(0.3);
      const samples = renderCueSamples(cue, 8000);
      const peak = Math.max(...samples.map(Math.abs));
      expect(peak).toBeGreaterThan(0);
      // Overlapping notes stay under a modest ceiling.
      expect(peak).toBeLessThanOrEqual(CUE_PEAK_GAIN * 1.5);
      // No click at the start or the end.
      expect(Math.abs(samples[0]!)).toBeLessThan(0.001);
      expect(Math.abs(samples.at(-1)!)).toBeLessThan(0.001);
      signatures.add(JSON.stringify(CUE_TONES[cue]));
    }
    expect(signatures.size).toBe(CALL_SOUND_CUES.length);
  });

  it('rises for join, falls for leave and ticks once for a hand', () => {
    const [joinA, joinB] = CUE_TONES.join;
    const [leaveA, leaveB] = CUE_TONES.leave;
    expect(joinB!.frequency).toBeGreaterThan(joinA!.frequency);
    expect(leaveB!.frequency).toBeLessThan(leaveA!.frequency);
    expect(CUE_TONES.hand).toHaveLength(1);
  });

  it('schedules one oscillator per note, scaled by volume', () => {
    const ramps: number[] = [];
    const node = () => ({ connect: vi.fn(), disconnect: vi.fn() });
    const context = {
      currentTime: 2,
      destination: {},
      createOscillator: () => ({
        ...node(),
        frequency: {
          setValueAtTime: vi.fn(),
          exponentialRampToValueAtTime: vi.fn(),
        },
        start: vi.fn(),
        stop: vi.fn(),
      }),
      createGain: () => ({
        ...node(),
        gain: {
          setValueAtTime: vi.fn(),
          linearRampToValueAtTime: (value: number) => ramps.push(value),
          exponentialRampToValueAtTime: vi.fn(),
        },
      }),
    } as unknown as BaseAudioContext;
    playCueTone(context, 'admitted', 0.5);
    expect(ramps).toHaveLength(CUE_TONES.admitted.length);
    expect(Math.max(...ramps)).toBeCloseTo(CUE_PEAK_GAIN * 0.5);
    ramps.length = 0;
    playCueTone(context, 'admitted', 0);
    expect(ramps).toHaveLength(0);
  });
});
