import { LumenError } from '../errors';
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

/** One operation per runtime and one built-in model download. */
export class LocalJobs {
  private readonly jobs = new Map<string, { state: LocalJob; controller?: AbortController; pace: Pace }>();

  constructor(private readonly onFinish?: (key: string, state: LocalJob) => void, private readonly clock: (tick: (ms: number) => void) => () => void = everyTick) {}

  status(key: string): LocalJob {
    const job = this.jobs.get(key);
    if (!job) return { state: 'idle' };
    if (job.state.state !== 'working' || !downloading(job.state.progress)) return job.state;
    const { progress } = job.state;
    const secondsLeft = progress.total ? job.pace.secondsLeft(progress.total) : undefined;
    return { state: 'working', progress: { ...progress, ...(secondsLeft === undefined ? {} : { secondsLeft }), ...(job.pace.stalled() ? { stalled: true } : {}) } };
  }

  /** Every operation started since Lumen opened. */
  all(): Record<string, LocalJob> {
    return Object.fromEntries([...this.jobs.keys()].map((key) => [key, this.status(key)]));
  }

  start(
    key: string,
    work: (job: JobContext) => Promise<string | undefined>,
    initial?: Pick<Progress, 'model' | 'phase' | 'purposes'>
  ): LocalJob {
    const existing = this.jobs.get(key);
    if (existing?.controller) throw new LumenError('local_job_busy', 409);
    const controller = new AbortController();
    const named = { ...(initial?.model ? { model: initial.model } : {}), ...(initial?.purposes ? { purposes: initial.purposes } : {}) };
    const pace = new Pace();
    const first: Progress = { completed: 0, ...(initial?.phase ? { phase: initial.phase } : {}), ...named };
    const item: { state: LocalJob; controller?: AbortController; pace: Pace } = { pace, state: { state: 'working', progress: first }, controller };
    this.jobs.set(key, item);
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
    void work({ signal, report }).then((model) => {
      item.state = { state: 'done', model };
    }).catch((error) => {
      item.state = controller.signal.aborted
        ? { state: 'cancelled' }
        : { state: 'failed', error: ended ?? (error instanceof LumenError ? error.code : 'local_job_failed'), ...named };
    }).finally(() => {
      stop();
      item.controller = undefined;
      try { this.onFinish?.(key, item.state); } catch { /* The database may close while cancelling at shutdown. */ }
    });
    return item.state;
  }

  cancel(key: string) {
    this.jobs.get(key)?.controller?.abort();
    return this.status(key);
  }

  close() {
    for (const key of this.jobs.keys()) this.cancel(key);
  }
}
