/** How fast a download goes, from what arrived in the last seconds. */
const WINDOW_MS = 15_000;
const LEAST_MS = 3_000;

export class Pace {
  private samples: { at: number; bytes: number }[] = [];

  /** Notes how much has arrived. A number that goes down starts over: it is another file. */
  add(bytes: number, at = Date.now()) {
    const last = this.samples.at(-1);
    if (last && bytes < last.bytes) this.samples = [];
    if (last && bytes === last.bytes && this.samples.length) return;
    this.samples.push({ at, bytes });
    // One sample older than the window stays, so a slow download still has two points.
    while (this.samples.length > 2 && this.samples[1]!.at < at - WINDOW_MS) this.samples.shift();
  }

  /** Seconds until `total` at this pace. Undefined at the start, and when nothing arrived for a while. */
  secondsLeft(total: number, now = Date.now()) {
    const first = this.samples[0], last = this.samples.at(-1);
    if (!first || !last || this.stalled(now)) return;
    const took = now - first.at, got = last.bytes - first.bytes;
    return took >= LEAST_MS && got > 0 && last.bytes < total ? Math.ceil(((total - last.bytes) * took) / got / 1000) : undefined;
  }

  /** Nothing new arrived for longer than the window. */
  stalled(now = Date.now()) {
    const last = this.samples.at(-1);
    return last !== undefined && now - last.at > WINDOW_MS;
  }
}
