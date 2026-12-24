import type { Keep } from '../chat-changes/added-since';
import { undoEntries } from '../chat-changes/undo-created';
import type { RelationshipStore } from '../db/relationships';
import type { Store } from '../db/store';
import { stale, type PlanContext } from './context';
import type { Plan, PlanDraft, PlanResult } from './types';

/** Called within the same write transaction that consumes the reviewed revision. */
export function createPlanRecords(
  store: Store, relationships: RelationshipStore, plan: Plan, draft: PlanDraft, context: PlanContext
): PlanResult {
  const ids = new Map(context.existing.map(({ ref, id }) => [ref, id]));
  const records = draft.records.map(({ ref, collectionId, data }) => {
    const [record] = store.createRecords(collectionId, [data], 'model', plan.model);
    if (!record) throw stale();
    // Indexing also resolves waiting wiki links, potentially beyond the reviewed scope.
    if (store.db.query('SELECT 1 FROM links WHERE target_id = ? OR source_id = ? LIMIT 1').get(record.id, record.id)) {
      throw stale();
    }
    ids.set(ref, record.id);
    return { ref, id: record.id, updatedAt: record.updatedAt };
  });
  const links = draft.links.map(({ from, to, label }) => {
    const sourceId = ids.get(from);
    const targetId = ids.get(to);
    if (!sourceId || !targetId) throw stale();
    const { created, relationship } = relationships.create({
      sourceId, targetId, label, origin: 'suggestion', originRef: plan.id,
    });
    // A matching active or tombstoned relationship belongs to its original creator.
    if (!created || relationship.originRef !== plan.id) throw stale();
    return { id: relationship.id, updatedAt: relationship.updatedAt };
  });
  return { records, links };
}

/** Takes back what was created. An entry that got something since stays, and Undo first says what that is. */
export function undoPlan(store: Store, relationships: RelationshipStore, plan: Plan, keep: Keep = {}): PlanResult {
  const { result, draft } = plan;
  if (!draft || !result) throw stale();
  let keptLinks = 0;
  for (const [index, entry] of result.links.entries()) {
    const link = relationships.find(entry.id);
    if (link?.status !== 'active') continue;
    if (link.updatedAt !== entry.updatedAt || link.originRef !== plan.id || link.label !== draft.links[index]?.label) {
      keptLinks++;
      continue;
    }
    relationships.remove(entry.id);
  }
  const kept = undoEntries(store, relationships, result.records.map(({ id }) => id), keep);
  return { ...result, keptLinks, keptRecords: kept.length };
}
