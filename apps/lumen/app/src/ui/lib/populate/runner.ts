/**
 * Runs a Smart Populate plan batch by batch with the chosen provider. Batches run one at
 * a time (the server has a single generation slot), each bounded in size; the run stops
 * at its last batch, at the spend cap, after repeated failures, on an error that a retry
 * cannot fix, or when the user stops or cancels it. A cancelled batch is dropped and never
 * sent again, and nothing runs once the run has ended. The network and storage are
 * injected so the whole schedule is fixture-tested.
 */
import { stoppedBeforeSending } from '../../../generate/chosen-model';
import type { UsageCharge } from '../../../usage/types';
import type { Field, RecordData } from '../../types';
import { DuplicateIndex, recordTitle, summarizeRun, type ResearchSummary, type RunCounts, type SummaryRecord } from './analysis';
import { batchInstruction, POPULATE_LIMITS, type PlannedBatch, type PopulateSettings } from './plan';

export interface BatchInput {
  batch: PlannedBatch;
  instruction: string;
  capped: boolean;
}

export interface BatchOutput {
  items: RecordData[];
  skipped: number;
  usage?: UsageCharge;
}

export interface RunnerDeps {
  fields: (collectionId: string) => Field[];
  /** Titles already in a dataset, read locally for duplicate checks and never sent to a model. */
  existingTitles: (collectionId: string) => Promise<string[]>;
  generate: (input: BatchInput, signal: AbortSignal, onRecord: (data: RecordData) => void) => Promise<BatchOutput>;
  /** Saves kept records when the run saves as it goes; returns their new ids. */
  save?: (collectionId: string, items: RecordData[]) => Promise<string[]>;
  wait: (ms: number, signal: AbortSignal) => Promise<void>;
  now: () => number;
  onUpdate: (state: RunState) => void;
}

export type BatchStatus = 'pending' | 'running' | 'done' | 'partial' | 'failed' | 'cancelled' | 'skipped';

export interface BatchState {
  batch: PlannedBatch;
  status: BatchStatus;
  received: number;
  kept: number;
  error?: string;
}

export interface KeptRecord extends SummaryRecord {
  batch: number;
  /** Set once the record is saved. */
  id?: string;
}

export type StopReason = 'complete' | 'budget' | 'unpriced' | 'failures' | 'fatal' | 'stopped' | 'cancelled';

export interface RunState {
  status: 'running' | 'stopping' | 'finished';
  reason?: StopReason;
  error?: string;
  batches: BatchState[];
  kept: KeptRecord[];
  /** Records of the running batch as they stream in, before duplicate checks. */
  streaming: RecordData[];
  counts: RunCounts;
  costUsd: number | null;
  unpriced: boolean;
  startedAt: number;
  finishedAt?: number;
  summary?: ResearchSummary;
}

/** Codes a second attempt can fix: nothing reached the provider. */
const RETRY = new Set(['generation_busy', 'key_unavailable']);
/** Codes worth moving on from: the next batch may well succeed. */
const SOFT = new Set(['generation_empty', 'model_output_limit', 'generation_failed', 'provider_timeout', 'provider_error', 'internal_error']);

const codeOf = (error: unknown) =>
  typeof error === 'object' && error !== null && typeof (error as { code?: unknown }).code === 'string'
    ? (error as { code: string }).code
    : 'generation_failed';

let active: AbortController | null = null;

/** Whether a populate run is going on anywhere in the app; only one runs at a time. */
export const populateRunning = () => active !== null;

export interface RunHandle {
  done: Promise<RunState>;
  /** Finishes the running batch, then ends the run. */
  stop: () => void;
  /** Ends the run now; the running batch is dropped and nothing more is sent. */
  cancel: () => void;
}

export function startPopulateRun(input: {
  batches: PlannedBatch[];
  settings: PopulateSettings;
  /** Explicit prompt input only. Never populate this from local run history. */
  syntheticTitles?: string[];
  deps: RunnerDeps;
}): RunHandle {
  if (active) throw Object.assign(new Error('generation_busy'), { code: 'generation_busy' });
  const controller = new AbortController();
  active = controller;
  let stopping = false;
  const { deps, settings } = input;
  const capped = settings.maxCostUsd > 0;
  const state: RunState = {
    status: 'running',
    batches: input.batches.map((batch) => ({ batch, status: 'pending', received: 0, kept: 0 })),
    kept: [],
    streaming: [],
    counts: {
      requested: input.batches.reduce((sum, batch) => sum + batch.count, 0),
      received: 0, kept: 0, invalid: 0, duplicateExisting: 0, duplicateRun: 0,
      failedBatches: 0, completedBatches: 0, plannedBatches: input.batches.length,
    },
    costUsd: null,
    unpriced: false,
    startedAt: deps.now(),
  };
  const emit = () => deps.onUpdate({ ...state, batches: state.batches.map((item) => ({ ...item })), kept: [...state.kept], streaming: [...state.streaming] });

  const indexes = new Map<string, DuplicateIndex>();
  const avoid = [...(input.syntheticTitles ?? [])];

  const addUsage = (usage: UsageCharge | undefined) => {
    if (!usage || typeof usage.costUsd !== 'number' || !Number.isFinite(usage.costUsd) || usage.costUsd < 0) {
      state.unpriced = true;
      return;
    }
    state.costUsd = (state.costUsd ?? 0) + usage.costUsd;
  };

  /** Ends before a batch whose likely cost would pass the cap. */
  const overBudget = () => {
    if (!capped) return false;
    const done = state.batches.filter((item) => item.status === 'done' || item.status === 'partial').length;
    const spent = state.costUsd ?? 0;
    const perBatch = done ? spent / done : 0;
    return spent + perBatch > settings.maxCostUsd;
  };

  const finish = (reason: StopReason, error?: string) => {
    for (const item of state.batches) if (item.status === 'pending') item.status = 'skipped';
    state.status = 'finished';
    state.reason = reason;
    state.error = error;
    state.streaming = [];
    state.finishedAt = deps.now();
    state.summary = summarizeRun({
      records: state.kept,
      counts: state.counts,
      planned: input.batches.map((batch) => ({ industry: batch.industry, count: batch.count })),
      fields: Object.fromEntries([...new Set(input.batches.map((batch) => batch.collectionId))].map((id) => [id, deps.fields(id)])),
      costUsd: state.costUsd,
      unpriced: state.unpriced,
      durationMs: state.finishedAt - state.startedAt,
    });
    emit();
    return { ...state };
  };

  const runBatch = async (item: BatchState) => {
    const { batch } = item;
    const instruction = batchInstruction(batch, settings, avoid);
    let attempt = 0;
    for (;;) {
      state.streaming = [];
      const received: RecordData[] = [];
      try {
        controller.signal.throwIfAborted();
        const output = await deps.generate({ batch, instruction, capped }, controller.signal, (data) => {
          received.push(data);
          state.streaming = [...received];
          item.received = received.length;
          emit();
        });
        addUsage(output.usage);
        state.counts.invalid += output.skipped;
        const items = output.items.length ? output.items : received;
        if (!items.length && state.unpriced && capped) throw Object.assign(new Error('generation_empty'), { code: 'generation_empty' });
        return { items, partial: false as const };
      } catch (error) {
        if (controller.signal.aborted) throw error;
        const code = codeOf(error);
        if (!capped && !received.length && RETRY.has(code) && attempt < POPULATE_LIMITS.busyRetries) {
          attempt += 1;
          await deps.wait(1_500 * attempt, controller.signal);
          continue;
        }
        // A failed request can still be billed, even when no records arrived.
        if (received.length || !(RETRY.has(code) || stoppedBeforeSending(code))) state.unpriced = true;
        if (received.length && SOFT.has(code)) {
          return { items: received, partial: true as const, code };
        }
        throw error;
      }
    }
  };

  const keep = async (item: BatchState, items: RecordData[]) => {
    const { batch } = item;
    const fields = deps.fields(batch.collectionId);
    let index = indexes.get(batch.collectionId);
    if (!index) {
      const titles = await deps.existingTitles(batch.collectionId).catch(() => []);
      controller.signal.throwIfAborted();
      index = new DuplicateIndex(titles);
      indexes.set(batch.collectionId, index);
    }
    const fresh: KeptRecord[] = [];
    for (const data of items.slice(0, batch.count)) {
      state.counts.received += 1;
      const title = recordTitle(fields, data);
      const duplicate = title ? index.match(title) : null;
      if (duplicate === 'existing') state.counts.duplicateExisting += 1;
      else if (duplicate === 'run') state.counts.duplicateRun += 1;
      else {
        if (title) {
          index.add(title, 'run');
          avoid.push(title);
        }
        fresh.push({ collectionId: batch.collectionId, industry: batch.industry, title, data, batch: batch.index });
      }
    }
    if (fresh.length && settings.saveMode === 'auto' && deps.save) {
      controller.signal.throwIfAborted();
      const ids = await deps.save(batch.collectionId, fresh.map((record) => record.data));
      fresh.forEach((record, position) => { record.id = ids[position]; });
    }
    item.kept = fresh.length;
    state.kept.push(...fresh);
    state.counts.kept += fresh.length;
  };

  const done = (async (): Promise<RunState> => {
    emit();
    let failuresInRow = 0;
    try {
      for (const item of state.batches) {
        if (controller.signal.aborted) return finish('cancelled');
        if (stopping) return finish('stopped');
        if (overBudget()) return finish('budget');
        item.status = 'running';
        emit();
        let result: Awaited<ReturnType<typeof runBatch>>;
        try {
          result = await runBatch(item);
        } catch (error) {
          state.streaming = [];
          if (controller.signal.aborted) {
            item.status = 'cancelled';
            return finish('cancelled');
          }
          const code = codeOf(error);
          item.status = 'failed';
          item.error = code;
          state.counts.failedBatches += 1;
          failuresInRow += 1;
          emit();
          if (capped && state.unpriced) return finish('unpriced', code);
          if (!SOFT.has(code)) return finish('fatal', code);
          if (failuresInRow >= POPULATE_LIMITS.failuresInRow) return finish('failures', code);
          continue;
        }
        if (controller.signal.aborted) {
          // The reply finished as the user cancelled: nothing from it is kept.
          item.status = 'cancelled';
          return finish('cancelled');
        }
        try {
          await keep(item, result.items);
        } catch (error) {
          if (controller.signal.aborted) {
            item.status = 'cancelled';
            return finish('cancelled');
          }
          item.status = 'failed';
          item.error = codeOf(error);
          state.counts.failedBatches += 1;
          return finish('fatal', item.error);
        }
        state.streaming = [];
        item.status = result.partial ? 'partial' : 'done';
        if (result.partial) item.error = result.code;
        state.counts.completedBatches += 1;
        failuresInRow = result.partial ? failuresInRow + 1 : 0;
        emit();
        const more = state.batches.some((next) => next.status === 'pending');
        if (capped && state.unpriced) return finish('unpriced', item.error);
        if (more && failuresInRow >= POPULATE_LIMITS.failuresInRow) return finish('failures', item.error);
      }
      return finish(controller.signal.aborted ? 'cancelled' : 'complete');
    } finally {
      if (active === controller) active = null;
    }
  })();

  return {
    done,
    stop: () => {
      if (state.status !== 'running') return;
      stopping = true;
      state.status = 'stopping';
      emit();
    },
    cancel: () => controller.abort(),
  };
}
