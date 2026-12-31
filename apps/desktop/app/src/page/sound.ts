import type { LocalChoices } from '../shared/choices/calls.ts';

export type Cue = 'create' | 'complete' | 'delete';

/** The same tones as on the website, and as loud. */
const VOLUME = { soft: 0.15, balanced: 0.35, lively: 0.6, bold: 0.85 } as const;
type Tone = {
  type: OscillatorType;
  from: number;
  to: number;
  /** After the first one, in seconds. */
  after?: number;
  lasts: number;
  gain: number;
};
const TONES: Record<Cue, Tone[]> = {
  create: [
    { type: 'triangle', from: 560, to: 980, lasts: 0.1, gain: 0.11 },
    {
      ...{ type: 'sine', from: 1180, to: 1560 },
      ...{ after: 0.045, lasts: 0.15, gain: 0.045 },
    },
  ],
  complete: [392, 523.25, 659.25].map((from, at) => ({
    type: at === 0 ? 'triangle' : 'sine',
    ...{ from, to: from * 1.035, after: at * 0.018 },
    ...{ lasts: 0.32, gain: at === 0 ? 0.065 : 0.045 },
  })),
  delete: [{ type: 'triangle', from: 250, to: 170, lasts: 0.16, gain: 0.075 }],
};
const SILENT = 0.0001;

let audio: AudioContext | null = null;

function play(tones: Tone[], volume: number): void {
  audio ??= new AudioContext();
  const context = audio;
  if (context.state === 'suspended') void context.resume().catch(() => {});
  const start = context.currentTime + 0.006;
  for (const { type, from, to, after = 0, lasts, gain } of tones) {
    const [at, tone, loud] = [
      start + after,
      context.createOscillator(),
      context.createGain(),
    ];
    tone.type = type;
    tone.frequency.setValueAtTime(from, at);
    tone.frequency.exponentialRampToValueAtTime(to, at + lasts);
    loud.gain.setValueAtTime(SILENT, at);
    loud.gain.exponentialRampToValueAtTime(gain * volume, at + 0.01);
    loud.gain.exponentialRampToValueAtTime(SILENT, at + lasts);
    tone.connect(loud).connect(context.destination);
    tone.start(at);
    tone.stop(at + lasts + 0.02);
  }
}

/** What the person chose, from whichever page plays it. */
type Heard = {
  choices(): Pick<LocalChoices, 'tasks.sounds' | 'tasks.volume'>;
};

/** A short sound for what somebody did, unless they want none. */
export function cue(page: Heard, which: Cue): void {
  const { 'tasks.sounds': sounds, 'tasks.volume': volume } = page.choices();
  if (sounds !== 'yes') return;
  try {
    play(TONES[which], VOLUME[volume]);
  } catch {
    // Nothing depends on it, and a Mac may have no sound at all.
  }
}
