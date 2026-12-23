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

export function undoPlan(store: Store, relationships: RelationshipStore, plan: Plan): PlanResult {
  const { result, draft } = plan;
  if (!draft || !result) throw stale();
  let keptLinks = 0;
  let keptRecords = 0;
  for (const [index, entry] of result.links.entries()) {
    const link = relationships.find(entry.id);
    if (link?.status !== 'active') continue;
    if (link.updatedAt !== entry.updatedAt || link.originRef !== plan.id || link.label !== draft.links[index]?.label) {
      keptLinks++;
      continue;
    }
    relationships.remove(entry.id);
  }
  for (const { id, ref, updatedAt } of result.records) {
    if (!store.links.describe(id)) continue;
    const record = store.getRecord(id);
    const proposed = draft.records.find((item) => item.ref === ref);
    const linked = store.db.query(`SELECT 1 FROM record_relationships
      WHERE status = 'active' AND (source_id = ? OR target_id = ?) LIMIT 1`).get(id, id)
      || store.db.query('SELECT 1 FROM links WHERE source_id = ? OR target_id = ? LIMIT 1').get(id, id);
    if (!proposed || linked || record.updatedAt !== updatedAt || record.collectionId !== proposed.collectionId
      || Object.entries(proposed.data).some(([key, value]) => record.data[key] !== value)
      || Object.keys(record.data).some((key) => !Object.hasOwn(proposed.data, key) && record.data[key] !== null)) {
      keptRecords++;
      continue;
    }
    store.deleteRecord(id);
  }
  return { ...result, keptLinks, keptRecords };
}
