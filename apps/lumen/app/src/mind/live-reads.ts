import { type FoundFile, type Look, newLook } from './files';
import { type Unneeded, unneededAs } from './not-needed';

/** waiting: another source is read first. stopped: paused with files left to read. idle: nothing to do now. */
export type ReadState = 'waiting' | 'looking' | 'reading' | 'stopped' | 'idle';

const MINUTE = 60_000;

/** What Lumen knows about reading one source only while it runs. Nothing of it is saved. */
export class LiveRead {
  state: ReadState = 'waiting';
  /** The last complete look, or the one under way when there is none yet. */
  look = newLook();
  looked = false;
  /** Every file the last look found, and those of them still to read. */
  found: ReadonlySet<string> = new Set();
  readonly pending = new Set<string>();
  /** Those of `pending` that nobody has to wait for. */
  readonly aside = new Map<string, Unneeded>();
  current: string | null = null;
  /** When the last file of a pass that read something was done. */
  readAt: number | null = null;
  private started = 0;
  private ended: number[] = [];

  /** Starts a look. The numbers of the one before stay on show until this one is complete. */
  begin(): Look {
    this.state = 'looking';
    const look = newLook();
    if (!this.looked) this.look = look;
    return look;
  }

  /** `own`: whether a file became a record once, is code the person is asked about, or was let in by them. Then it is no matter of its name or size. */
  read(look: Look, files: readonly FoundFile[], changed: readonly FoundFile[], now: number, own: (path: string) => boolean = () => false) {
    this.look = look;
    this.looked = true;
    this.found = new Set(files.map((file) => file.path));
    this.pending.clear();
    this.aside.clear();
    for (const file of changed) {
      this.pending.add(file.path);
      const why = unneededAs(file);
      if (why && !own(file.path)) this.aside.set(file.path, why);
    }
    this.state = 'reading';
    this.started = now;
    this.ended = [];
  }

  done(path: string, now: number) {
    this.pending.delete(path);
    this.aside.delete(path);
    this.current = null;
    this.ended.push(now);
    while (this.ended[0]! < now - MINUTE) this.ended.shift();
  }

  /** The pass over this source ended, whether or not every file was read. With `more`, the rest comes by itself. */
  end(now: number, more = false) {
    if (this.state === 'reading' && !this.pending.size && this.ended.length) this.readAt = now;
    this.state = more ? 'waiting' : this.pending.size ? 'stopped' : 'idle';
    this.current = null;
  }

  /** Files per minute lately, or null while that would only be a guess. */
  perMinute(now: number) {
    const span = Math.min(MINUTE, now - this.started);
    const last = this.ended.at(-1);
    if (this.state !== 'reading' || this.ended.length < 10 || span < 10_000 || last === undefined || now - last > 30_000) return null;
    return Math.max(1, Math.round(this.ended.filter((time) => time >= now - span).length * MINUTE / span));
  }
}
