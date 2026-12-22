/**
 * The network side of Smart Populate, on Lumen's own local API: the streaming generate
 * route in preview mode (nothing is saved by it), the bulk record route for saving with
 * the model as provenance, and the title list for local duplicate checks.
 */
import type { UsageCharge } from '../../../usage/types';
import { ApiError, api, apiStream } from '../../api';
import type { LinkedRecord, RecordData, StoredRecord } from '../../types';
import { syntheticTitles, type PreferenceStore } from './provenance';
import type { BatchInput, BatchOutput, KeptRecord } from './runner';

type StreamEvent =
  | { type: 'started'; total: number }
  | { type: 'record'; index: number; data: RecordData }
  | { type: 'skipped'; index: number }
  | { type: 'done'; received: number; skipped: number; usage?: UsageCharge };

export interface ModelChoice {
  provider: string;
  model?: string;
}

export async function generateBatch(
  choice: ModelChoice,
  input: BatchInput,
  signal: AbortSignal,
  onRecord: (data: RecordData) => void,
  transport: { stream: typeof apiStream; request: typeof api } = { stream: apiStream, request: api }
): Promise<BatchOutput> {
  const body = {
    provider: choice.provider,
    model: choice.model,
    instruction: input.instruction,
    count: input.batch.count,
    locale: input.batch.locale,
    preview: true,
    includeUsage: true,
  };
  const path = `/api/collections/${encodeURIComponent(input.batch.collectionId)}/generate`;
  const items: RecordData[] = [];
  // Assigned in the event callback, so the type is stated rather than narrowed from the start value.
  let done = undefined as Extract<StreamEvent, { type: 'done' }> | undefined;
  try {
    await transport.stream<StreamEvent>(`${path}/stream`, {
      body,
      signal,
      onEvent: (event) => {
        if (event.type === 'record') {
          items.push(event.data);
          onRecord(event.data);
        } else if (event.type === 'done') done = event;
      },
    });
  } catch (error) {
    // The first attempt may already have been billed without a usage report.
    if (input.capped || signal.aborted) throw error;
    if (!(error instanceof ApiError && error.code === 'provider_non_streaming') || items.length) throw error;
    const result = await transport.request<{ items?: RecordData[]; skipped: number; usage?: UsageCharge }>(path, { method: 'POST', body, signal });
    for (const data of result.items ?? []) onRecord(data);
    return { items: result.items ?? [], skipped: result.skipped, usage: result.usage };
  }
  if (!done) throw new ApiError('offline');
  if (!items.length) throw new ApiError('generation_empty');
  return { items, skipped: done.skipped, usage: done.usage };
}

export function populateSaveBody(items: RecordData[], model: string) {
  return { items, source: 'generate', synthetic: true, model, resolveRelations: true };
}

/** Saves generated records with the model named in their version history. */
export async function saveGenerated(collectionId: string, items: RecordData[], model: string) {
  const result = await api<StoredRecord[] | { records: StoredRecord[] }>(`/api/collections/${encodeURIComponent(collectionId)}/records/bulk`, {
    method: 'POST',
    body: populateSaveBody(items, model),
  });
  return (Array.isArray(result) ? result : result.records).map((record) => record.id);
}

/** A closing review keeps receipts for saves already sent and starts no more. */
export async function saveReviewed(
  records: Pick<KeptRecord, 'collectionId' | 'data'>[],
  selection: boolean[],
  model: string,
  signal: AbortSignal,
  save = saveGenerated
) {
  const chosen = records.map((item, index) => ({ item, index })).filter(({ index }) => selection[index]);
  const saved: { index: number; id: string }[] = [];
  let failed = 0;
  let lastError: unknown;
  for (const id of [...new Set(chosen.map(({ item }) => item.collectionId))]) {
    const group = chosen.filter(({ item }) => item.collectionId === id);
    try {
      if (signal.aborted) break;
      const ids = await save(id, group.map(({ item }) => item.data), model);
      group.forEach(({ index }, position) => { if (ids[position]) saved.push({ index, id: ids[position]! }); });
    } catch (error) {
      failed += group.length;
      lastError = error;
    }
  }
  return { saved, failed, lastError };
}

/** Saved rows and this session's sample titles feed the local duplicate index only. */
export async function datasetTitles(collectionId: string, store: PreferenceStore) {
  const query = new URLSearchParams({ q: '', limit: '5000', collection: collectionId });
  const saved = await api<LinkedRecord[]>(`/api/titles?${query}`);
  return [...saved.map((record) => record.title), ...syntheticTitles([collectionId], store)];
}

export function abortableWait(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(new ApiError('cancelled'));
    const timer = setTimeout(() => { signal.removeEventListener('abort', stop); resolve(); }, ms);
    const stop = () => { clearTimeout(timer); reject(new ApiError('cancelled')); };
    signal.addEventListener('abort', stop, { once: true });
  });
}
