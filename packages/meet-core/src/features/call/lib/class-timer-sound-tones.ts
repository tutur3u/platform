import { type CueNote, playCueNotes } from './call-sound-tones';
import type { ClassTimerSoundCue } from './class-timer-sounds';

/**
 * Original room timer cues synthesized with Web Audio, in the same soft
 * envelope as the call's other cues. Ticks are short and quiet so a
 * countdown never drowns a speaker; Time's up is a three-note bell that
 * rings out a little longer.
 */
export const CLASS_TIMER_TONES: Record<ClassTimerSoundCue, CueNote[]> = {
  // Two bright rising notes: the timer is on.
  start: [
    { frequency: 659.25, at: 0, duration: 0.12, type: 'sine', level: 0.8 },
    { frequency: 987.77, at: 0.09, duration: 0.2, type: 'sine', level: 1 },
  ],
  // One soft wooden tick.
  tick: [
    { frequency: 1046.5, at: 0, duration: 0.06, type: 'triangle', level: 0.55 },
  ],
  // A major arpeggio with a quiet octave shimmer that rings out.
  end: [
    { frequency: 783.99, at: 0, duration: 0.6, type: 'sine', level: 0.9 },
    { frequency: 987.77, at: 0.14, duration: 0.6, type: 'sine', level: 0.9 },
    { frequency: 1174.66, at: 0.28, duration: 0.9, type: 'sine', level: 1 },
    { frequency: 2349.32, at: 0.28, duration: 0.5, type: 'sine', level: 0.25 },
  ],
  // A gentle downward glide: on hold.
  pause: [
    {
      frequency: 659.25,
      glideTo: 440,
      at: 0,
      duration: 0.16,
      type: 'sine',
      level: 0.7,
    },
  ],
  // The same glide upward: running again.
  resume: [
    {
      frequency: 440,
      glideTo: 659.25,
      at: 0,
      duration: 0.16,
      type: 'sine',
      level: 0.7,
    },
  ],
};

/** Schedules one room timer cue on an unlocked context. `volume` is 0–1. */
export function playClassTimerTone(
  context: BaseAudioContext,
  cue: ClassTimerSoundCue,
  volume: number
) {
  playCueNotes(context, CLASS_TIMER_TONES[cue], volume);
}
