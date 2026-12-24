import type { Progress } from './jobs';

/** The built-in model and the installers report bytes without naming the phase. */
export const downloading = ({ phase, total }: Progress) => phase === 'downloading' || (phase === undefined && total !== undefined);

/** A download ends when nothing new arrived for this long. */
export const SILENT_MS = 5 * 60_000;
/** A step that works on what is here, such as checking, unpacking or loading, tells no bytes and gets this long. */
export const STEP_MS = 45 * 60_000;
/** How often the time is counted. */
export const TICK_MS = 5_000;

/** Bytes are on their way: some are known to be missing, or an unknown number has begun to arrive. */
const arriving = (progress: Progress) => downloading(progress)
  && (progress.total === undefined ? progress.completed > 0 : progress.completed < progress.total);

/** Counts how long a job has been without a sign of life. A download that moves may take as long as it needs. */
export class Patience {
  private waited = 0;
  private bytes = 0;
  private step: string;

  constructor(first: Progress) { this.step = this.name(first); }

  private name(progress: Progress) { return arriving(progress) ? 'arriving' : progress.phase ?? 'setup'; }

  note(progress: Progress) {
    const step = this.name(progress);
    // A number that goes down is a part fetched again. Only what arrives after it counts.
    if (step !== this.step || progress.completed > this.bytes) this.waited = 0;
    this.step = step;
    this.bytes = progress.completed;
  }

  /** Adds time that went by, and says why the job ends when that was too much. */
  pass(ms: number): 'local_job_stalled' | 'local_job_timeout' | undefined {
    this.waited += ms;
    // While preparing, it waits for the source to answer.
    if (this.step === 'arriving' || this.step === 'preparing') return this.waited >= SILENT_MS ? 'local_job_stalled' : undefined;
    return this.waited >= STEP_MS ? 'local_job_timeout' : undefined;
  }
}

/** Calls `tick` with the time that went by. A computer that slept counts as one tick, so a download gets its time after waking. */
export function everyTick(tick: (ms: number) => void, every = TICK_MS): () => void {
  let last = Date.now();
  const timer = setInterval(() => {
    const now = Date.now();
    tick(Math.min(Math.max(now - last, 0), 2 * every));
    last = now;
  }, every);
  timer.unref?.();
  return () => clearInterval(timer);
}
