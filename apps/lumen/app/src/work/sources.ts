import type { EmbeddingService } from '../embeddings/service';
import type { IndexStatus } from '../embeddings/types';
import type { LocalJobs } from '../local-ai/jobs';
import type { Autopilot } from '../mind/autopilot';
import type { MindStatus } from '../mind/types';
import { minutesLeft } from '../ui/lib/find-run';
import { THINK, type WorkJob, type WorkSource, type WorkState } from './types';

const READ = 'read:';
const TASKS = { links: 'connect', brief: 'summary', facts: 'compare', questions: 'questions' } as const;
const PHASES = { connecting: 'connect', understanding: 'summary', comparing: 'compare', asking: 'questions' } as const;

/** Reading folders and zips: one job for each that is not done. */
export function readingWork(mind: Autopilot, now: () => number = Date.now): WorkSource {
  const { sources } = mind;
  const all = () => mind.settings().running;
  return {
    jobs: () => sources.list().flatMap(({ id, name, paused, undone, scannedAt, error }): WorkJob[] => {
      if (undone) return [];
      const job = { id: READ + id, kind: 'read' as const, name };
      const live = sources.live.get(id);
      const counted = sources.toRead(id);
      const left = counted?.left ?? 0;
      const stands = paused || !all();
      // A source that was read before is looked through again every minute. That is no work until something in it is new.
      if (!left && scannedAt !== null) return error && error !== 'mind_truncated' && !stands ? [{ ...job, state: 'attention', why: error, can: ['retry'] }] : [];
      const total = counted?.files;
      const known = { unit: 'files' as const, ...(total !== undefined && { done: total - left, total }) };
      // While everything is paused, one folder cannot go on alone, and its button must not start all the other work.
      if (stands) return [{ ...job, ...known, state: 'paused', can: all() ? ['resume'] : [] }];
      if (live?.state === 'looking' && !live.looked) return [{ ...job, state: 'working', unit: 'files', done: live.look.files, can: ['pause'] }];
      if (live?.state === 'reading') {
        const speed = live.perMinute(now());
        return [{ ...job, ...known, state: 'working', ...(live.current && { current: live.current }), ...(speed && { secondsLeft: Math.round(left / speed * 60) }), can: ['pause'] }];
      }
      return [{ ...job, ...known, state: 'waiting', why: [...sources.live].some(([other, { state }]) => other !== id && (state === 'reading' || state === 'looking')) ? 'turn' : 'soon', can: ['pause'] }];
    }),
    act: (job, action) => {
      const id = job.slice(READ.length);
      if (action === 'retry') { void mind.run(true); return; }
      sources.pause(id, action === 'pause');
      mind.soon();
    },
  };
}

/** Why a model does not go on with new records by itself, when there are some. */
function heldUp({ ai, settings }: MindStatus) {
  if (!settings.ai || !settings.running) return null;
  if (ai.state === 'needs_model' || ai.state === 'needs_key' || ai.state === 'first' || ai.state === 'ask' || ai.state === 'web') return ai.state;
  if (ai.closed) return 'web';
  return ai.state === 'waiting' ? 'limit' : null;
}

/** What models do with the records: connections, the summary, facts. */
export function mindWork(mind: Autopilot, now: () => number = Date.now): WorkSource {
  return {
    jobs: () => {
      const jobs: WorkJob[] = [];
      const { going, last } = mind.finder;
      if (going) {
        const { progress, model } = going;
        const minutes = minutesLeft(progress, now());
        jobs.push({ id: 'connect', kind: 'connect', state: 'working', unit: 'records', ...(progress.total && { done: progress.done, total: progress.total }), startedAt: progress.startedAt,
          ...(minutes !== null && { secondsLeft: Math.max(1, minutes * 60) }), model: model.model, ...(model.place === 'cloud' && { costUsd: progress.costUsd, unpriced: progress.unpriced }), can: ['stop'] });
      } else if (last?.error) jobs.push({ id: 'connect', kind: 'connect', state: 'attention', why: last.error, model: last.model.model });
      const status = mind.status();
      const { phase, model, since, done, total } = mind.doing;
      const { next, progress: read } = mind.after;
      const kind = next ? TASKS[next] : 'summary';
      const amount = total ? { done, total } : phase === 'connecting' ? read : null;
      // Without a model it is over at once: links the person lets Lumen make.
      if (model && phase in PHASES) jobs.push({ id: THINK, kind: PHASES[phase as keyof typeof PHASES], state: 'working', model, startedAt: since,
        ...(amount && { ...amount, unit: 'records' as const }), can: ['stop'] });
      else if (!status.settings.running) jobs.push({ id: 'mind', kind: 'mind', state: 'paused', can: ['resume'] });
      else if (mind.waitsForModel()) {
        const why = heldUp(status);
        // The limit ends by itself tomorrow, and the line about a first reading once it was seen. A key, a model or a yes needs the person.
        if (why) jobs.push({ id: THINK, kind, state: why === 'limit' || why === 'first' ? 'waiting' : 'attention', why, can: ['stop'] });
        else if (status.settings.ai && status.ai.lastError) jobs.push({ id: THINK, kind, state: 'attention', why: status.ai.lastError, can: ['retry', 'stop'] });
        // Between two requests after an import, so the sign does not say it is done in the middle.
        else if (next) jobs.push({ id: THINK, kind, ...(mind.rests ? { state: 'waiting', why: 'soon' } : { state: 'working' }), can: ['stop'] });
      }
      return jobs;
    },
    // Between two requests there can be no job for a moment, and the line of a failed one can be put away. The card of the import offers both then too.
    always: (id, action) => id === THINK && (action === 'stop' || (action === 'retry' && mind.settings().ai && mind.settings().running)),
    act: (id, action) => {
      if (id === 'connect') mind.finder.cancel();
      // Only this survives a restart: nothing is sent again until the person starts it.
      else if (action === 'stop') mind.configure({ ai: false, here: true });
      else if (action === 'resume') mind.configure({ running: true });
      else if (action === 'retry') void mind.run(true);
    },
  };
}

/** Search by meaning is an extra. Until a person sets it up there is nothing to wait for, and nothing is wrong. */
const SETUP = ['embeddings_download_required', 'embeddings_model_required', 'embeddings_consent_required', 'embeddings_builtin_unavailable', 'embeddings_elsewhere', 'embeddings_passed_on'];

/** The search by meaning, and an index for another model that is made beside it. */
export function indexWork(embeddings: EmbeddingService): WorkSource {
  const one = (id: string, { state, ready, total, reason, retryAt }: Omit<IndexStatus, 'next'>): WorkJob[] => {
    if (state === 'off' || ready >= total || (reason && SETUP.includes(reason))) return [];
    const now: WorkState = state === 'indexing' ? 'working' : state === 'waiting' || retryAt ? 'waiting' : 'attention';
    return [{ id, kind: 'index', state: now, done: ready, total, unit: 'records', ...(now !== 'working' && { why: reason ?? (now === 'waiting' ? 'soon' : 'embeddings_unavailable') }) }];
  };
  return { jobs: () => { const { next, ...status } = embeddings.status(); return [...one('index', status), ...(next ? one('index:next', next) : [])]; } };
}

/** Models on their way to this computer. `kind` is also the start of each id, followed by the engine. */
export function downloadWork(kind: 'model' | 'speech', jobs: LocalJobs): WorkSource {
  return {
    jobs: () => Object.entries(jobs.all()).flatMap(([key, job]): WorkJob[] => {
      if (job.state !== 'working') return [];
      const { completed, total, phase, secondsLeft, model } = job.progress;
      const arriving = total && (phase === undefined || phase === 'downloading');
      return [{ id: `${kind}:${key}`, kind, state: 'working', ...(model && { name: model }), ...(arriving && { done: completed, total, unit: 'bytes' }), ...(secondsLeft !== undefined && { secondsLeft }), can: ['stop'] }];
    }),
    act: (id) => { jobs.cancel(id.slice(kind.length + 1)); },
  };
}
