import type { Hit } from '../retrieval/types';
import type { LinkedRecord } from '../db/links';
import type { Store, StoredRecord } from '../db/store';
import { LumenError } from '../errors';

export const ASK = { question: 2_000, records: 200, chars: 40_000 } as const;

export type AskSource = LinkedRecord & { linked: boolean; passage?: { start: number; end: number; updatedAt: number; collectionUpdatedAt: number } };

export function askRecords(store: Store, ids: readonly string[], collectionId?: string) {
  const records: StoredRecord[] = [];
  for (const id of new Set(ids)) {
    try {
      const record = store.getRecord(id);
      if (!collectionId || record.collectionId === collectionId) records.push(record);
    } catch (error) {
      if (!(error instanceof LumenError) || error.code !== 'not_found') throw error;
    }
  }
  return records;
}

export function askContext(store: Store, base: StoredRecord[], collectionId?: string, expandLinks = true, hits?: ReadonlyMap<string, Hit>) {
  const numbered: AskSource[] = [];
  const lines: string[] = [];
  const baseIds = new Set(base.map((record) => record.id));
  const included = new Set<string>();
  const names = new Map<string, string>();
  let used = 0;

  const add = (record: StoredRecord, linkedFrom?: number) => {
    const index = numbered.length + 1;
    const linked = linkedFrom !== undefined;
    if ((linked || !collectionId) && !names.has(record.collectionId)) {
      names.set(record.collectionId, store.getCollection(record.collectionId).name);
    }
    const label = linked ? ` (linked from [${linkedFrom}], collection ${JSON.stringify(names.get(record.collectionId))})`
      : collectionId ? '' : ` (collection ${JSON.stringify(names.get(record.collectionId))})`;
    const origin = record.synthetic ? ' (synthetic sample, exclude from factual analysis)' : '';
    const source = store.links.describe(record.id);
    if (!source) return false;
    const hit = hits?.get(record.id);
    const evidence = hit ? { title: source.title.slice(0, 200), section: hit.path, excerpt: hit.excerpt } : record.data;
    const line = `[${index}]${label}${origin} ${JSON.stringify(evidence)}`;
    if (used + line.length + Number(lines.length > 0) > ASK.chars) return false;
    used += line.length + Number(lines.length > 0);
    // Store only a locator, never another copy of field text or headings in the conversation.
    const passage = hit && { start: hit.start, end: hit.end, updatedAt: record.updatedAt,
      collectionUpdatedAt: store.getCollection(record.collectionId).updatedAt };
    numbered.push({ ...source, linked, ...(passage ? { passage } : {}) });
    lines.push(line);
    included.add(record.id);
    return true;
  };

  const includedBase: StoredRecord[] = [];
  for (const record of base.slice(0, ASK.records)) {
    if ((!collectionId || record.collectionId === collectionId) && add(record)) includedBase.push(record);
  }
  for (const [index, record] of includedBase.entries()) {
    if (!expandLinks) break;
    if (numbered.length >= ASK.records) break;
    for (const id of store.links.neighbours([record.id], ASK.records)) {
      if (baseIds.has(id) || included.has(id)) continue;
      add(store.getRecord(id), index + 1);
      if (numbered.length >= ASK.records) break;
    }
  }
  if (!numbered.length) throw new LumenError('nothing_to_ask');
  // Add relationship labels only when both records are already part of the selected evidence.
  const positions = new Map(numbered.map((record, index) => [record.id, index + 1]));
  const marks = numbered.map(() => '?').join(',');
  const edges = store.db.query(`
    SELECT source_id, target_id, label FROM record_relationships
    WHERE status = 'active' AND source_id IN (${marks}) AND target_id IN (${marks})
    ORDER BY created_at DESC, id LIMIT 200`).all(...positions.keys(), ...positions.keys()) as
    { source_id: string; target_id: string; label: string }[];
  for (const edge of edges) {
    const line = `[${positions.get(edge.source_id)}] -> [${positions.get(edge.target_id)}] ${JSON.stringify(edge.label)}`;
    if (used + line.length + 1 > ASK.chars) break;
    lines.push(line);
    used += line.length + 1;
  }
  return { numbered, lines };
}

export function citeAnswer(text: string, numbered: readonly AskSource[]) {
  const sources: AskSource[] = [];
  const answer = text.slice(0, 20_000).replace(/ ?\[(\d{1,3})\]/g, (marker, number: string) => {
    const source = numbered[Number(number) - 1];
    if (!source) return '';
    let index = sources.indexOf(source);
    if (index === -1) index = sources.push(source) - 1;
    return `${marker.startsWith(' ') ? ' ' : ''}[${index + 1}]`;
  });
  return { answer, citations: sources.map((source) => source.id), sources };
}
