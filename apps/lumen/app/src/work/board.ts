import type { Logger } from '../logs/logger';
import type { WorkAction, WorkJob, WorkSource } from './types';

/**
 * Everything in a project that takes time, in one place. Whoever does such work adds a source with a few lines;
 * the sign in the sidebar, Home and the list of running work all read from here.
 */
export class WorkBoard {
  private readonly sources: WorkSource[] = [];
  /** Failures the person has put away. The same job shows again when it fails for another reason. */
  private readonly closed = new Set<string>();

  constructor(private readonly logger?: Logger) {}

  add(...sources: WorkSource[]) {
    this.sources.push(...sources);
    return this;
  }

  private of(source: WorkSource): WorkJob[] {
    try {
      return source.jobs().filter((job) => job.state !== 'attention' || !this.closed.has(keyOf(job)))
        .map((job) => job.state === 'attention' ? { ...job, can: [...job.can ?? [], 'close'] } : job);
    } catch {
      // One that cannot say how far it is must not hide the others.
      this.logger?.log('error', 'app', 'work', 'Could not read how far work is');
      return [];
    }
  }

  jobs(): WorkJob[] { return this.sources.flatMap((source) => this.of(source)); }

  /** A job can end or change while the click is on its way. Then nothing happens but what `always` holds, and the list says how things are. */
  act(id: string, action: WorkAction) {
    for (const source of this.sources) {
      if (source.always?.(id, action)) return void source.act?.(id, action);
      const job = this.of(source).find((item) => item.id === id);
      if (!job) continue;
      if (action === 'close' && job.can?.includes('close')) this.closed.add(keyOf(job));
      else if (job.can?.includes(action)) source.act?.(id, action);
      return;
    }
  }
}

const keyOf = ({ id, why }: WorkJob) => `${id} ${why ?? ''}`;
