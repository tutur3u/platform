import { z } from 'zod';
import type { Store } from '../db/store';
import { CLOUD_EMBEDDINGS } from '../embeddings/cloud-models';
import { isLoopbackBaseURL, isSafeLocalModelId } from '../local-ai/catalog';
import type { Logger } from '../logs/logger';
import type { Place } from '../review/types';
import { type SourceSteps, STEP_TASKS, type StepDone, type StepTask } from './step-tasks';

const count = z.number().int().nonnegative();
const note = z.object({
  task: z.enum(STEP_TASKS), provider: z.string(), model: z.string(), place: z.enum(['device', 'network', 'cloud']),
  /** Every request that left, also one that failed. `mixed` ones held records from elsewhere too, and count here with all they took. */
  requests: count, failed: count, mixed: count, ms: count,
  /** In billionths of a dollar. `unpriced` requests have no known cost and are not in it. */
  nanos: count, unpriced: count, last: count,
});
type Note = z.infer<typeof note>;
const kept = z.object({ from: count, notes: z.array(note) });

/**
 * One request to a model about records, once it has ended. `records` are all whose text or facts were in it, also those that
 * only went along, and an id of anything else, such as a message, counts as one from elsewhere. Names in earlier decisions are
 * not among them. A file that is read has no record yet, so `source` names where it belongs. For `media` each file is one
 * request, and `model` is the name of the program as the page shows it.
 */
export interface StepRequest { task: StepTask; provider: string; model: string; place: Place; records: readonly string[]; source?: string; ms: number; costUsd: number | null; failed: boolean }

const DOLLAR = 1_000_000_000;
const setting = (id: string) => `mind.steps.${id}`;

function read(store: Store, id: string) {
  try { return kept.safeParse(JSON.parse(store.getSetting(setting(id)) ?? 'null')).data ?? null; } catch { return null; }
}

/** From the moment a source is added, so that nothing is missing in what is counted for it. */
export const beginSteps = (store: Store, id: string, now: number) => store.setSetting(setting(id), JSON.stringify({ from: now, notes: [] }));
export const forgetSteps = (store: Store, id: string) => store.setSetting(setting(id), null);

/**
 * Counts one request for every source it had records of. Only numbers and the name of the model are kept: no words and no
 * ids of records, so nothing of a deleted record stays here. The reply is paid for and worth more than its count, so where
 * that cannot be written the request is left out, and only the code of the error is logged.
 */
export function noteStep(store: Store, { task, provider, model, place, records, source: given, ms, costUsd, failed }: StepRequest, logger?: Logger, now = Date.now()) {
  const ids = [...new Set(records)];
  if (!ids.length && !given) return;
  const add = () => store.db.transaction(() => {
    const sources = (given ? store.db.query('SELECT id, ?2 AS n FROM mind_sources WHERE id = ?1').all(given, ids.length)
      : store.db.query(`SELECT source_id AS id, count(DISTINCT record_id) AS n FROM mind_files
      WHERE record_id IN (SELECT value FROM json_each(?)) GROUP BY source_id`).all(JSON.stringify(ids))) as { id: string; n: number }[];
    for (const source of sources) {
      const all = read(store, source.id) ?? { from: now, notes: [] };
      let own = all.notes.find((item) => item.task === task && item.provider === provider && item.model === model && item.place === place);
      if (!own) all.notes.push(own = { task, provider, model, place, requests: 0, failed: 0, mixed: 0, ms: 0, nanos: 0, unpriced: 0, last: now } satisfies Note);
      own.requests += 1;
      own.failed += Number(failed);
      own.mixed += Number(source.n < ids.length);
      own.ms += Math.max(0, Math.round(ms));
      own.nanos += Math.max(0, Math.round((costUsd ?? 0) * DOLLAR));
      own.unpriced += Number(costUsd === null);
      own.last = now;
      store.setSetting(setting(source.id), JSON.stringify(all));
    }
  }).immediate();
  try { add(); } catch (error) {
    const errorCode = String((error as { code?: unknown } | null)?.code ?? 'unknown');
    logger?.log('warn', 'ai', 'step_not_counted', 'A request could not be counted for its folder', { task, errorCode });
  }
}

/** Where the vectors of older versions came from. Each keeps the address it was asked at. */
function indexedBy(endpoint: string, model: string): Pick<StepDone, 'provider' | 'place'> {
  if (endpoint.startsWith('builtin:')) return { provider: 'builtin', place: 'device' };
  const cloud = CLOUD_EMBEDDINGS.find(({ host }) => endpoint.startsWith(`https://${host}/`));
  if (cloud) return { provider: cloud.id, place: 'cloud' };
  return { provider: endpoint.endsWith('/api/embed') ? 'ollama' : 'lmstudio', place: !isSafeLocalModelId(model) ? 'cloud' : isLoopbackBaseURL(endpoint) ? 'device' : 'network' };
}

/** Which model did what for a source, only from what was kept when it happened. The settings of today say nothing about it. */
export function stepsOf(store: Store, id: string, createdAt: number): SourceSteps {
  const own = read(store, id);
  const whole = own !== null && own.from <= createdAt;
  const steps: StepDone[] = (own?.notes ?? []).toSorted((a, b) => b.last - a.last).map(({ task, provider, model, place, requests, failed, mixed, ms, nanos, unpriced }) => ({
    task, provider, model, place, counts: { requests, failed, mixed, ms, costUsd: nanos / DOLLAR, unpriced },
  }));
  if (!whole) {
    const older = store.db.query(`SELECT DISTINCT e.model, e.endpoint FROM mind_files f JOIN embeddings e ON e.record_id = f.record_id
      JOIN records r ON r.id = e.record_id AND r.deleted = 0 WHERE f.source_id = ? AND e.endpoint IS NOT NULL`).all(id) as { model: string; endpoint: string }[];
    for (const { model, endpoint } of older) {
      const by = indexedBy(endpoint, model);
      if (!steps.some((step) => step.task === 'index' && step.model === model && step.provider === by.provider && step.place === by.place)) steps.push({ task: 'index', model, ...by, counts: null });
    }
  }
  return { recorded: whole, since: whole ? null : own?.from ?? null, steps: steps.sort((a, b) => STEP_TASKS.indexOf(a.task) - STEP_TASKS.indexOf(b.task)) };
}
