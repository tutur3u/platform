import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import {
  LOCAL_SERVICES,
  type LocalDownload,
  type LocalLoad,
  type LocalServiceId,
  type LocalWork,
} from '../../shared/local-models.ts';
import {
  type Check,
  exactly,
  list,
  oneOf,
  orNull,
  whole,
} from '../pages/check.ts';
import { type Job, known, localId } from './values.ts';

type Kept = Pick<LocalDownload, 'service' | 'model' | 'completed' | 'total'>;
const MOST = 50;
const form = list(
  exactly({
    service: oneOf(...LOCAL_SERVICES),
    model: localId,
    completed: whole(),
    total: orNull(whole()),
  }),
  MOST
) as Check<Kept[]>;

/** Ollama adds `:latest`, and LM Studio may leave out who made a model. */
export function isSame(
  service: LocalServiceId,
  wanted: string,
  id: string
): boolean {
  const [a, b] = [wanted.toLowerCase(), id.toLowerCase()];
  if (a === b) return true;
  return service === 'ollama'
    ? `${a}:latest` === b || a === `${b}:latest`
    : b.endsWith(`/${a}`) || a.endsWith(`/${b}`) || b.startsWith(`${a}@`);
}

/** Only these belong to a download. The others are about memory. */
const FETCHING = ['preparing', 'downloading', 'verifying'];

/**
 * The downloads that were started here and aren't complete. The engine forgets
 * them when it stops, so their names are kept in a small file of the app. The
 * parts that arrived are kept by the service itself. Nothing starts because a
 * name is in here.
 */
export class KeptDownloads {
  readonly #path: string;
  #list: Kept[];
  #text = '';
  /** What each service was last asked to do since the app is open. */
  readonly #last = new Map<
    LocalServiceId,
    { model: string; isDownload: boolean }
  >();

  constructor(path: string) {
    this.#path = path;
    try {
      this.#list = form(JSON.parse(readFileSync(path, 'utf8')));
    } catch {
      // Nothing was kept yet, or the file is damaged.
      this.#list = [];
    }
  }

  #write(): void {
    try {
      const text = JSON.stringify(this.#list);
      if (text === this.#text) return;
      const next = `${this.#path}.new`;
      writeFileSync(next, text, { mode: 0o600 });
      renameSync(next, this.#path);
      this.#text = text;
    } catch {
      console.warn('[models] The list of downloads could not be kept');
    }
  }

  has(service: LocalServiceId, model: string): boolean {
    return this.#list.some(
      (one) => one.service === service && one.model === model
    );
  }

  started(service: LocalServiceId, model: string): void {
    this.#last.set(service, { model, isDownload: true });
    if (this.has(service, model)) return;
    const added = { service, model, completed: 0, total: null };
    this.#list = [...this.#list, added].slice(-MOST);
    this.#write();
  }

  loading(service: LocalServiceId, model: string): void {
    this.#last.set(service, { model, isDownload: false });
  }

  drop(isGone: (one: Kept) => boolean): void {
    const left = this.#list.filter((one) => !isGone(one));
    if (left.length === this.#list.length) return;
    this.#list = left;
    this.#write();
  }

  /** Everything that is under way or waits, from what the engine says now. */
  work(jobs: Record<string, Job>): LocalWork {
    const loads: LocalLoad[] = [];
    const busy = LOCAL_SERVICES.filter((id) => jobs[id]?.state === 'working');
    for (const service of LOCAL_SERVICES) {
      const job = jobs[service];
      const last = this.#last.get(service);
      const phase = job?.progress?.phase;
      const model = job?.progress?.model;
      if (job?.state === 'working' && model) {
        if (phase && FETCHING.includes(phase)) this.started(service, model);
        else if (!last?.isDownload || last.model !== model)
          loads.push({ service, model, state: 'working' });
      }
      if (job?.state === 'done' && last?.isDownload)
        this.drop((one) => one.service === service && one.model === last.model);
      if (job?.state === 'failed' && last && !last.isDownload)
        loads.push({
          ...{ service, model: last.model, state: 'failed' },
          code: known(job.error ?? ''),
        });
    }
    let isMoved = false;
    const downloads = this.#list.map((kept): LocalDownload => {
      const job = jobs[kept.service];
      const progress = job?.progress;
      if (job?.state === 'working' && progress?.model === kept.model) {
        const { completed, total, phase, secondsLeft, stalled } = progress;
        if (total) Object.assign(kept, { completed, total });
        return {
          ...kept,
          state: 'working',
          ...(phase && { phase }),
          ...(secondsLeft !== undefined && { secondsLeft }),
          ...(stalled && { stalled }),
        };
      }
      const last = this.#last.get(kept.service);
      const isLast = last?.isDownload && last.model === kept.model;
      if (isLast && job && job.state !== 'idle') isMoved = true;
      return isLast && job?.state === 'failed'
        ? { ...kept, state: 'failed', code: known(job.error ?? '') }
        : { ...kept, state: 'paused' };
    });
    // Once at the end of a download, and not with every part that arrives.
    if (isMoved) this.#write();
    return { downloads, loads, busy };
  }
}
