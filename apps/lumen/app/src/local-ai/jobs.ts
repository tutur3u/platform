import { LumenError } from '../errors';
import { asOneWork } from '../net/offline';
import type { ModelPurpose } from './catalog';
import { Pace } from './pace';
import { downloading, everyTick, Patience } from './patience';

export type ProgressPhase = 'preparing' | 'downloading' | 'verifying' | 'loading' | 'timing' | 'updating';

export interface Progress {
  completed: number;
  total?: number;
  phase?: ProgressPhase;
  model?: string;
  /** What the model is being set up for. */
  purposes?: readonly ModelPurpose[];
  /** While downloading, at the pace of the last seconds. */
  secondsLeft?: number;
  /** Nothing has arrived for a while. */
  stalled?: boolean;
}

export type LocalJob = { state: 'idle' } | { state: 'working'; progress: Progress }
  | { state: 'done'; model?: string } | { state: 'cancelled' } | { state: 'failed'; error: string; model?: string; purposes?: readonly ModelPurpose[] };

export interface JobContext {
  signal: AbortSignal;
  report: (progress: Progress) => void;
}

interface Item { state: LocalJob; controller?: AbortController; pace: Pace }

/** One operation per runtime and one built-in model download. */
export class LocalJobs {
  /** The built-in model waits for a yes in each project, so its download is no other project's. */
  private readonly builtin = new Map<string, Item>();
  /** What was begun here, and not in another project. */
  private readonly own = new Set<Item>();

  constructor(private readonly onFinish?: (key: string, state: LocalJob) => void, private readonly clock: (tick: (ms: number) => void) => () => void = everyTick,
    private readonly runtimes = new Map<string, Item>()) {}

  private in(key: string) { return key === 'builtin' ? this.builtin : this.runtimes; }

  /** The same list for another project: a runtime serves all of them. `onFinish` hears only of what is begun with this one. */
  sharing(onFinish: (key: string, state: LocalJob) => void) { return new LocalJobs(onFinish, this.clock, this.runtimes); }

  status(key: string): LocalJob {
    const job = this.in(key).get(key);
    if (!job) return { state: 'idle' };
    if (job.state.state !== 'working' || !downloading(job.state.progress)) return job.state;
    const { progress } = job.state;
    const secondsLeft = progress.total ? job.pace.secondsLeft(progress.total) : undefined;
    return { state: 'working', progress: { ...progress, ...(secondsLeft === undefined ? {} : { secondsLeft }), ...(job.pace.stalled() ? { stalled: true } : {}) } };
  }

  /** Every operation started since Lumen opened. */
  all(): Record<string, LocalJob> {
    return Object.fromEntries([...this.runtimes.keys(), ...this.builtin.keys()].map((key) => [key, this.status(key)]));
  }

  start(
    key: string,
    work: (job: JobContext) => Promise<string | undefined>,
    initial?: Pick<Progress, 'model' | 'phase' | 'purposes'>
  ): LocalJob {
    const existing = this.in(key).get(key);
    if (existing?.controller) throw new LumenError('local_job_busy', 409);
    const controller = new AbortController();
    const named = { ...(initial?.model ? { model: initial.model } : {}), ...(initial?.purposes ? { purposes: initial.purposes } : {}) };
    const pace = new Pace();
    const first: Progress = { completed: 0, ...(initial?.phase ? { phase: initial.phase } : {}), ...named };
    const item: Item = { pace, state: { state: 'working', progress: first }, controller };
    this.in(key).set(key, item);
    this.own.add(item);
    const patience = new Patience(first);
    const limit = new AbortController();
    let ended: string | undefined;
    const stop = this.clock((ms) => {
      ended ??= patience.pass(ms);
      if (ended) limit.abort();
    });
    const signal = AbortSignal.any([controller.signal, limit.signal]);
    const report = (progress: Progress) => {
      patience.note(progress);
      if (downloading(progress)) pace.add(progress.completed);
      item.state = {
        state: 'working',
        progress: {
          ...named,
          ...progress,
        },
      };
    };
    void asOneWork(() => work({ signal, report })).then((model) => {
      item.state = { state: 'done', model };
    }).catch((error) => {
      item.state = controller.signal.aborted
        ? { state: 'cancelled' }
        : { state: 'failed', error: ended ?? (error instanceof LumenError ? error.code : 'local_job_failed'), ...named };
    }).finally(() => {
      stop();
      item.controller = undefined;
      this.own.delete(item);
      try { this.onFinish?.(key, item.state); } catch { /* The database may close while cancelling at shutdown. */ }
    });
    return item.state;
  }

  /** Keeps the place of `key` while `work` runs, so that nothing else begins with this runtime. What was said there before stays. */
  async hold<Result>(key: string, model: string, work: (signal: AbortSignal) => Promise<Result>): Promise<Result> {
    const before = this.in(key).get(key);
    if (before?.controller) throw new LumenError('local_job_busy', 409);
    const controller = new AbortController();
    const item: Item = { pace: new Pace(), state: { state: 'working', progress: { completed: 0, phase: 'preparing', model } }, controller };
    this.in(key).set(key, item);
    this.own.add(item);
    try { return await work(controller.signal); } finally {
      this.own.delete(item);
      if (before) this.in(key).set(key, before);
      else this.in(key).delete(key);
    }
  }

  cancel(key: string) {
    this.in(key).get(key)?.controller?.abort();
    return this.status(key);
  }

  /** Ends what was begun here. */
  close() { for (const { controller } of this.own) controller?.abort(); }
}
