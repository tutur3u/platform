import { LumenError } from '../errors';

/** A model that says when to come back. */
export class LaterError extends LumenError {
  constructor(code: string, readonly waitMs: number) { super(code, 502); }
}

/** Work for one request to the model. */
export interface Job {
  /** What the request is for. An edited record is a new item. */
  items: string[];
  /** Saves its result before it ends, so nothing finished is lost. */
  run(signal: AbortSignal, limitMs: number): Promise<void>;
}

export interface KeeperWork {
  /** The chosen model. Undefined while there is none that may run by itself. */
  key(): string | undefined;
  /** Whether a person is waiting for a model on this computer. */
  asking(): boolean;
  /** The next items that are not in the index, leaving out the ones to skip. */
  next(most: number, skip: (item: string) => boolean): Job | undefined;
  /** Nothing is left, apart from single items the model refuses. */
  settled?(): void;
}

/** How often to look for new, changed and imported records. */
const LOOK_MS = 5_000;
const ASKING_MS = 1_000;
const WATCH_MS = 250;
const FIRST_PAUSE_MS = 2_000;
const LONGEST_PAUSE_MS = 5 * 60_000;
/** One item the model refuses while it takes others is tried again after this long. */
const HOLD_MS = 10 * 60_000;
const FIRST_SIZE = 8;
const LARGEST_SIZE = 16;
/** Requests in a row that have to work before a larger one is tried. */
const STEADY = 10;
const FIRST_LIMIT_MS = 30_000;
const LONGEST_LIMIT_MS = 2 * 60_000;
/** Failures that can come from what was sent, so a smaller request may work. After any other, only waiting helps. */
const OF_ITEMS = new Set([
  'embeddings_unavailable', 'embeddings_timeout', 'embeddings_invalid_response', 'embeddings_builtin_unavailable', 'provider_rejected',
]);
/** No provider makes Lumen wait longer than this without another try. */
const LONGEST_ASKED_MS = 60 * 60_000;
/** The request had to wait for an answer to a person, so nothing is wrong with the model. */
const WAITING = 'embeddings_waiting';
/** A record in the request was deleted for good before it left, so the next request is built without it. */
const ERASED = 'record_erased';
const GIVE_WAY = () => new LumenError(WAITING, 409);

/**
 * Keeps an index complete while Lumen is open. It sends one small request at a time, stops for a person who is asking,
 * and after a failure waits a little longer each time, with a smaller request that may take longer.
 */
export class IndexKeeper {
  private timer?: ReturnType<typeof setTimeout>;
  private running?: Promise<void>;
  private stop?: AbortController;
  private started = false;
  private closed = false;
  private key?: string;
  private size = FIRST_SIZE;
  private steady = 0;
  private failures = 0;
  private failed?: { code: string; retryAt: number };
  /** Items that failed alone since the last success. The next attempt goes to another one. */
  private readonly suspects = new Set<string>();
  private readonly held = new Map<string, { tries: number; until: number; code: string }>();

  /** Whether the last look found nothing to do. */
  private idle = false;

  /** `pace` makes every wait shorter in tests. */
  constructor(private readonly work: KeeperWork, private readonly pace = 1) {}

  start() {
    this.started = true;
    this.schedule(0);
  }

  close() {
    this.closed = true;
    clearTimeout(this.timer);
    this.stop?.abort();
  }

  /** Tries again now, whatever failed before. */
  wake() {
    this.forget();
    if (!this.running) this.schedule(0);
  }

  /** The model answered something else, so a pause after a failure can end now. */
  resume() {
    if (this.failed) this.failed.retryAt = 0;
  }

  /** Stops the request that is running, so the model is free. The records in it come back later. */
  async giveWay() {
    this.stop?.abort(GIVE_WAY());
    await this.running;
  }

  /** Whether it goes on by itself with this model now. */
  active(key: string) {
    return this.started && !this.closed && this.work.key() === key;
  }

  /** The failure it is waiting after, if any. */
  pause(key: string) {
    if (key !== this.key) return undefined;
    if (this.failed) return this.failed;
    const held = this.idle ? [...this.held.values()].filter(({ until }) => until > Date.now()).sort((a, b) => a.until - b.until)[0] : undefined;
    return held && { code: held.code, retryAt: held.until };
  }

  private schedule(ms: number) {
    if (!this.started || this.closed) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.running = this.step().catch(() => LOOK_MS).then((next) => {
        this.running = undefined;
        this.schedule(next);
      });
    }, ms * this.pace);
    this.timer.unref?.();
  }

  private forget() {
    this.size = FIRST_SIZE;
    this.steady = 0;
    this.failures = 0;
    this.failed = undefined;
    this.idle = false;
    this.suspects.clear();
    this.held.clear();
  }

  /** At most one request. Gives the time until the next step. */
  private async step(): Promise<number> {
    const key = this.work.key();
    if (key !== this.key) {
      this.forget();
      this.key = key;
    }
    if (!key) return LOOK_MS;
    if (this.work.asking()) return ASKING_MS;
    const now = Date.now();
    // A long pause is cut into short ones, because the person may choose another model meanwhile.
    if (this.failed && this.failed.retryAt > now) return Math.min((this.failed.retryAt - now) / this.pace, LOOK_MS);
    let skipped = false;
    const held = (item: string) => {
      const holds = (this.held.get(item)?.until ?? 0) > now;
      skipped ||= holds;
      return holds;
    };
    let job = this.work.next(this.size, (item) => this.suspects.has(item) || held(item));
    if (!job && this.suspects.size) {
      this.suspects.clear();
      job = this.work.next(this.size, held);
    }
    this.idle = !job;
    if (!job) {
      this.failed = undefined;
      // Whatever was held is in the index now, was edited or was deleted.
      if (!skipped) this.held.clear();
      this.work.settled?.();
      return LOOK_MS;
    }
    const stop = this.stop = new AbortController();
    const watch = setInterval(() => { if (!this.closed && (this.work.asking() || this.work.key() !== key)) stop.abort(GIVE_WAY()); }, WATCH_MS * this.pace);
    try {
      await job.run(stop.signal, Math.min(FIRST_LIMIT_MS * 2 ** this.failures, LONGEST_LIMIT_MS) * this.pace);
      this.succeed(job);
      return 0;
    } catch (error) {
      const code = error instanceof LumenError ? error.code : 'embeddings_unavailable';
      if (stop.signal.aborted || code === WAITING) return ASKING_MS;
      if (code === ERASED) return 0;
      this.fail(job, code, error instanceof LaterError ? error.waitMs : 0);
      return 0;
    } finally {
      clearInterval(watch);
      this.stop = undefined;
    }
  }

  private succeed(job: Job) {
    for (const item of job.items) this.held.delete(item);
    // One item that failed alone between others that worked is at fault itself. Several in a row point to the model.
    for (const item of this.suspects) {
      const tries = (this.held.get(item)?.tries ?? 0) + 1;
      const until = this.suspects.size === 1 || tries > 1 ? Date.now() + HOLD_MS * tries * this.pace : 0;
      this.held.set(item, { tries, until, code: this.failed?.code ?? 'embeddings_unavailable' });
    }
    this.suspects.clear();
    this.failures = 0;
    this.failed = undefined;
    this.steady += 1;
    if (this.steady < STEADY) return;
    this.steady = 0;
    this.size = Math.min(LARGEST_SIZE, this.size * 2);
  }

  private fail(job: Job, code: string, asked: number) {
    this.steady = 0;
    if (!OF_ITEMS.has(code)) { /* The same request again, later. */ }
    else if (job.items.length > 1) this.size = Math.ceil(job.items.length / 2);
    else {
      this.size = 1;
      this.suspects.add(job.items[0]!);
    }
    this.failed = { code, retryAt: Date.now() + Math.max(Math.min(FIRST_PAUSE_MS * 2 ** this.failures, LONGEST_PAUSE_MS), Math.min(asked, LONGEST_ASKED_MS)) * this.pace };
    this.failures += 1;
  }
}
