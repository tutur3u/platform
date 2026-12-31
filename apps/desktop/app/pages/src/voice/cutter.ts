import { LIVE_INPUT_RATE } from './types';

/** A stretch of a recording, in samples. `quiet` holds no speech and is not written down. */
export interface Stretch { from: number; to: number; quiet: boolean }

const FRAME = LIVE_INPUT_RATE / 50;
const seconds = (value: number) => Math.round(value * 50);
/** The longer a stretch has become, the shorter the pause that ends it. More words together are written down better. */
const PAUSES = [[seconds(6), seconds(0.6)], [seconds(12), seconds(0.35)], [seconds(20), seconds(0.2)]] as const;
/** Without any pause it ends here, at the quietest place of its last seconds. */
const MOST = seconds(28);
const LOOK_BACK = seconds(8);
/** Below this a frame is silence on any microphone. */
const FLOOR = 0.002;
/** Speech is not shorter than this. */
const SPOKEN = seconds(0.1);

/** Finds the places between words where a recording that has no end yet can be cut. It keeps loudness only, no sound. */
export class Cutter {
  private from = 0;
  private readonly rest: number[] = [];
  private levels: number[] = [];

  /** The stretches that ended with these samples. */
  push(pcm: Int16Array): Stretch[] {
    const found: Stretch[] = [];
    let at = 0;
    while (at < pcm.length) {
      while (this.rest.length < FRAME && at < pcm.length) this.rest.push(pcm[at++]!);
      if (this.rest.length < FRAME) break;
      let sum = 0;
      for (const sample of this.rest) sum += (sample / 0x8000) ** 2;
      this.levels.push(Math.sqrt(sum / FRAME));
      this.rest.length = 0;
      const cut = this.cut();
      if (cut) found.push(this.take(cut));
    }
    return found;
  }

  /** What is left when the recording ends. */
  end(): Stretch | undefined {
    const { from } = this;
    const to = from + this.levels.length * FRAME + this.rest.length;
    if (to === from) return undefined;
    const quiet = this.silent(this.levels) && this.rest.length < FRAME;
    this.from = to;
    this.levels = [];
    this.rest.length = 0;
    return { from, to, quiet };
  }

  /** Above the noise of the room, which every microphone has more or less of. */
  private bar(levels: readonly number[]) {
    const sorted = [...levels].sort((a, b) => a - b);
    const noise = sorted[Math.floor(sorted.length * 0.1)] ?? 0;
    const loud = sorted[Math.floor(sorted.length * 0.95)] ?? 0;
    return Math.max(FLOOR, Math.min(noise * 3, loud * 0.2));
  }

  private silent(levels: readonly number[]) {
    return levels.filter((level) => level > FLOOR * 1.5).length < SPOKEN;
  }

  private cut() {
    const { levels } = this;
    const { length } = levels;
    // Half a second apart is close enough, and spares sorting for every frame.
    if (length < PAUSES[0][0] || length % 5) return 0;
    const pause = PAUSES.findLast(([least]) => length >= least)![1];
    const bar = this.bar(levels);
    let still = 0;
    while (still < length && levels[length - 1 - still]! <= bar) still += 1;
    // In the middle of the pause, so neither side loses the edge of a word.
    if (still >= pause) return length - Math.floor(Math.min(still, pause) / 2);
    if (length < MOST) return 0;
    let best = length - 1;
    let least = Infinity;
    for (let index = length - LOOK_BACK; index < length - 5; index += 1) {
      let sum = 0;
      for (let near = 0; near < 5; near += 1) sum += levels[index + near]!;
      if (sum < least) { least = sum; best = index + 2; }
    }
    return best;
  }

  private take(frames: number): Stretch {
    const { from } = this;
    const quiet = this.silent(this.levels.slice(0, frames));
    this.levels = this.levels.slice(frames);
    this.from = from + frames * FRAME;
    return { from, to: this.from, quiet };
  }
}
