import { LumenError } from '../errors';

export type ProgressPhase = 'preparing' | 'downloading' | 'verifying' | 'loading';

export interface Progress {
  completed: number;
  total?: number;
  phase?: ProgressPhase;
  model?: string;
}

export type LocalJob = { state: 'idle' } | { state: 'working'; progress: Progress }
  | { state: 'done'; model?: string } | { state: 'cancelled' } | { state: 'failed'; error: string };

export interface JobContext {
  signal: AbortSignal;
  report: (progress: Progress) => void;
}

const JOB_TIMEOUT = 45 * 60_000;

/** One operation per runtime and one built-in model download. */
export class LocalJobs {
  private readonly jobs = new Map<string, { state: LocalJob; controller?: AbortController }>();

  constructor(private readonly onFinish?: (key: string, state: LocalJob) => void) {}

  status(key: string): LocalJob {
    return this.jobs.get(key)?.state ?? { state: 'idle' };
  }

  start(
    key: string,
    work: (job: JobContext) => Promise<string | undefined>,
    initial?: Pick<Progress, 'model' | 'phase'>
  ): LocalJob {
    const existing = this.jobs.get(key);
    if (existing?.controller) throw new LumenError('local_job_busy', 409);
    const controller = new AbortController();
    const item: { state: LocalJob; controller?: AbortController } = {
      state: {
        state: 'working',
        progress: {
          completed: 0,
          ...(initial?.phase ? { phase: initial.phase } : {}),
          ...(initial?.model ? { model: initial.model } : {}),
        },
      },
      controller,
    };
    this.jobs.set(key, item);
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(JOB_TIMEOUT)]);
    const report = (progress: Progress) => {
      item.state = {
        state: 'working',
        progress: {
          ...(initial?.model ? { model: initial.model } : {}),
          ...progress,
        },
      };
    };
    void work({ signal, report }).then((model) => {
      item.state = { state: 'done', model };
    }).catch((error) => {
      item.state = controller.signal.aborted
        ? { state: 'cancelled' }
        : { state: 'failed', error: signal.aborted ? 'local_job_timeout' : error instanceof LumenError ? error.code : 'local_job_failed' };
    }).finally(() => {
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
