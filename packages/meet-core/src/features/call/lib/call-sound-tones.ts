import type { CallSoundCue } from './call-sounds';

/**
 * Original in-call cues synthesized with Web Audio. Each cue is a few soft
 * sine or triangle notes with a short attack and exponential release, kept
 * under 300 ms so it never competes with speech.
 */
export interface CueNote {
  /** Hz at the note start. */
  frequency: number;
  /** Optional glide target in Hz, reached at the end of the note. */
  glideTo?: number;
  /** Seconds after the cue starts. */
  at: number;
  /** Seconds, including the release. */
  duration: number;
  type: 'sine' | 'triangle';
  /** Relative loudness inside the cue, 0–1. */
  level: number;
}

/** Peak gain at full playback volume: quiet next to speech. */
export const CUE_PEAK_GAIN = 0.08;
const ATTACK_SECONDS = 0.012;
const FLOOR_GAIN = 0.0001;

export const CUE_TONES: Record<CallSoundCue, CueNote[]> = {
  // Rising fifth: someone arrived.
  join: [
    { frequency: 523.25, at: 0, duration: 0.14, type: 'sine', level: 0.8 },
    { frequency: 783.99, at: 0.1, duration: 0.18, type: 'sine', level: 1 },
  ],
  // Falling sixth, softer: someone left.
  leave: [
    { frequency: 659.25, at: 0, duration: 0.14, type: 'sine', level: 0.8 },
    { frequency: 392, at: 0.1, duration: 0.18, type: 'sine', level: 0.7 },
  ],
  // One bright, short tick.
  hand: [
    { frequency: 1318.51, at: 0, duration: 0.09, type: 'triangle', level: 1 },
  ],
  // Soft pop: a quick downward glide.
  chat: [
    {
      frequency: 880,
      glideTo: 587.33,
      at: 0,
      duration: 0.12,
      type: 'sine',
      level: 0.9,
    },
  ],
  // Three-note rise: you are in.
  admitted: [
    { frequency: 523.25, at: 0, duration: 0.12, type: 'sine', level: 0.7 },
    { frequency: 659.25, at: 0.08, duration: 0.12, type: 'sine', level: 0.8 },
    { frequency: 783.99, at: 0.16, duration: 0.13, type: 'sine', level: 1 },
  ],
  // Two even knocks: someone is waiting to be let in.
  waiting: [
    { frequency: 698.46, at: 0, duration: 0.1, type: 'triangle', level: 0.9 },
    { frequency: 698.46, at: 0.14, duration: 0.12, type: 'triangle', level: 1 },
  ],
  // Low steady pair: the room is being recorded.
  recording: [
    { frequency: 440, at: 0, duration: 0.12, type: 'sine', level: 0.9 },
    { frequency: 440, at: 0.15, duration: 0.14, type: 'sine', level: 0.9 },
  ],
};

export function cueDurationSeconds(cue: CallSoundCue) {
  return Math.max(...CUE_TONES[cue].map((note) => note.at + note.duration));
}

/** Schedules one cue on an unlocked context. `volume` is 0–1. */
export function playCueTone(
  context: BaseAudioContext,
  cue: CallSoundCue,
  volume: number
) {
  playCueNotes(context, CUE_TONES[cue], volume);
}

/** Schedules notes with the cue envelope on an unlocked context. */
export function playCueNotes(
  context: BaseAudioContext,
  notes: readonly CueNote[],
  volume: number
) {
  const start = context.currentTime;
  for (const note of notes) {
    const peak = CUE_PEAK_GAIN * note.level * volume;
    if (peak <= FLOOR_GAIN) continue;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = note.type;
    oscillator.connect(gain);
    gain.connect(context.destination);
    const at = start + note.at;
    const end = at + note.duration;
    oscillator.frequency.setValueAtTime(note.frequency, at);
    if (note.glideTo)
      oscillator.frequency.exponentialRampToValueAtTime(note.glideTo, end);
    gain.gain.setValueAtTime(FLOOR_GAIN, at);
    gain.gain.linearRampToValueAtTime(peak, at + ATTACK_SECONDS);
    gain.gain.exponentialRampToValueAtTime(FLOOR_GAIN, end);
    oscillator.start(at);
    oscillator.stop(end + 0.01);
    oscillator.onended = () => {
      oscillator.disconnect();
      gain.disconnect();
    };
  }
}

/**
 * Renders a cue to mono samples with the same envelope as {@link playCueTone},
 * for previews and tests that have no Web Audio.
 */
export function renderCueSamples(
  cue: CallSoundCue,
  sampleRate = 44100,
  volume = 1
) {
  const samples = new Float32Array(
    Math.ceil(cueDurationSeconds(cue) * sampleRate) + 1
  );
  for (const note of CUE_TONES[cue]) {
    const peak = CUE_PEAK_GAIN * note.level * volume;
    const first = Math.round(note.at * sampleRate);
    const count = Math.round(note.duration * sampleRate);
    let phase = 0;
    for (let i = 0; i < count && first + i < samples.length; i++) {
      const t = i / sampleRate;
      const progress = t / note.duration;
      const frequency = note.glideTo
        ? note.frequency * (note.glideTo / note.frequency) ** progress
        : note.frequency;
      phase += (2 * Math.PI * frequency) / sampleRate;
      const envelope =
        t < ATTACK_SECONDS
          ? FLOOR_GAIN + (peak - FLOOR_GAIN) * (t / ATTACK_SECONDS)
          : peak *
            (FLOOR_GAIN / peak) **
              ((t - ATTACK_SECONDS) / (note.duration - ATTACK_SECONDS));
      const cycle = (phase / (2 * Math.PI)) % 1;
      const wave =
        note.type === 'sine' ? Math.sin(phase) : 1 - 4 * Math.abs(cycle - 0.5);
      samples[first + i]! += envelope * wave;
    }
  }
  return samples;
}
