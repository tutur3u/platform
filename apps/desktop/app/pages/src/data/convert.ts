import type { Store, StoredRecord } from '../db/store';
import { type LinkMark, RELATIONSHIP_LABEL_MAX, RelationshipStore } from '../db/relationships';
import { convertWhole } from '../domain/convert-record';
import { LIMITS } from '../domain/fields';
import { LumenError } from '../errors';
import { copyFacts } from '../facts/copy';
import { HistoryStore } from './history';

/** What Undo needs: the deletions to take back, and the exact state each new record was left in. */
export interface ConvertUndo {
  removed: { id: string; version: number }[];
  /** `facts`: how many facts the new record was given. One that was removed since leaves no other trace. */
  created: { id: string; updatedAt: number; from: string; facts?: number }[];
  /** When the conversion was done. Direct links made later are somebody's own. */
  links?: LinkMark;
}

const text = (value: unknown, most: number): value is string => typeof value === 'string' && value.length > 0 && value.length <= most;

function strings(input: unknown, most: number): Record<string, string> {
  if (input === undefined) return {};
  if (typeof input !== 'object' || input === null || Array.isArray(input)) throw new LumenError('invalid_request');
  const entries = Object.entries(input).filter(([, value]) => value !== null);
  if (entries.length > LIMITS.fields || entries.some(([, value]) => !text(value, most))) throw new LumenError('invalid_request');
  return Object.fromEntries(entries);
}

const factsOf = (store: Store, id: string) => (store.db.query("SELECT count(*) AS n FROM facts WHERE record_id = ? AND state IN ('current', 'past', 'refused')").get(id) as { n: number }).n;

/** Notes in a deletion which record stands there now, so that deleting that one for good finds what the move left of it. */
function tookPlace(store: Store, deletion: number, version?: { id: number }) {
  if (version) store.db.query('UPDATE record_versions SET base_version = ? WHERE id = ?').run(version.id, deletion);
}

/**
 * Copies records into another collection, or moves them there. Everything happens or nothing does. A move
 * takes the links along: those written in the record, those in other records that name it, and direct ones.
 */
export function convertRecords(store: Store, targetId: string, body: Record<string, unknown>) {
  const { ids, move } = body;
  if (!Array.isArray(ids) || !ids.length || ids.length > LIMITS.bulk || ids.some((id) => !text(id, 80))) throw new LumenError('invalid_request');
  const mapping = strings(body.mapping, 40);
  const labels = strings(body.labels, 80);
  const history = new HistoryStore(store);
  const relationships = new RelationshipStore(store.db, store.links);
  return store.db.transaction(() => {
    const originals = [...new Set<string>(ids)].map((id) => store.getRecord(id));
    const [sourceId] = originals.map((record) => record.collectionId);
    if (sourceId === targetId || originals.some((record) => record.collectionId !== sourceId)) throw new LumenError('invalid_request');
    const from = store.getCollection(sourceId!).fields;
    const to = store.getCollection(targetId).fields;
    const leaving = new Set(move === true ? originals.map((record) => record.id) : []);
    const whole = originals.map((record) => convertWhole(record.data, from, to, mapping, { labels, leaving }));
    const created = originals.map((record, index) => store.createRecords(targetId, [whole[index]!.data], 'user', undefined, {
      synthetic: record.synthetic, extra: [whole[index]!.extra], before: [whole[index]!.data],
    })[0]!);
    const fieldOf = (field: string) => to.find(({ key }) => mapping[key] === field)?.key ?? null;
    const moved = new Map(move === true ? originals.map((record, index) => [record.id, created[index]!.id]) : []);
    originals.forEach((record, index) => {
      const { id } = created[index]!;
      for (const { field, ids: linked } of whole[index]!.links) {
        const label = (labels[field.key] || field.label).slice(0, RELATIONSHIP_LABEL_MAX);
        for (const other of linked) {
          const end = moved.get(other) ?? other;
          if (end !== id && relationships.kept(end)) relationships.create({ sourceId: id, targetId: end, label }, true, true);
        }
      }
      store.links.carry(record.id, id, moved);
      // The original this record was made from can still be opened.
      const raw = history.latest(record.id)?.rawId;
      if (raw) store.db.query('UPDATE record_versions SET raw_id = ? WHERE record_id = ?').run(raw, id);
      copyFacts(store, record.id, id, fieldOf, move === true);
    });
    let removed: ConvertUndo['removed'] = [];
    if (moved.size) {
      for (const [old, id] of moved) {
        // A relation field cannot name a record of another collection, so the link stands by itself.
        for (const { sourceId, label } of store.links.relationsTo(old)) {
          if (!moved.has(sourceId)) relationships.create({ sourceId, targetId: id, label: label.slice(0, RELATIONSHIP_LABEL_MAX) }, true);
        }
        store.links.repoint(old, id, moved);
      }
      relationships.carry(moved);
      removed = history.deleteWithUndo([...moved.keys()]).undo;
      for (const { id, version } of removed) tookPlace(store, version, history.latest(moved.get(id)!));
      for (const [index, record] of originals.entries()) store.keepCreated(created[index]!.id, record.createdAt);
    }
    const records: StoredRecord[] = created.map(({ id }) => store.getRecord(id));
    const undo: ConvertUndo = { removed, created: records.map(({ id, updatedAt }, index) => ({ id, updatedAt, from: originals[index]!.id, facts: factsOf(store, id) })), links: relationships.mark() };
    return { records, undo };
  }).immediate();
}

/** Brings the originals back and takes the new records away, unless one of either was changed since. */
export function undoConvert(store: Store, body: Record<string, unknown>) {
  const { removed, created, links } = body as Partial<ConvertUndo>;
  if (!Array.isArray(created) || !created.length || created.length > LIMITS.bulk || !Array.isArray(removed)
    || created.some((item) => !item || !text(item.id, 80) || !text(item.from, 80) || (item.facts !== undefined && !Number.isSafeInteger(item.facts)))
    || (links !== undefined && (!Number.isSafeInteger(links?.row) || !Number.isSafeInteger(links.at)))) throw new LumenError('invalid_request');
  const history = new HistoryStore(store);
  const relationships = new RelationshipStore(store.db, store.links);
  return store.db.transaction(() => {
    for (const item of created) if (store.getRecord(item.id).updatedAt !== item.updatedAt) throw new LumenError('record_changed', 409);
    // A fact removed since would come back, and nobody asked for that.
    for (const item of created) if (item.facts !== undefined && item.facts !== factsOf(store, item.id)) throw new LumenError('record_changed', 409);
    // Facts written or checked on a new record since would be lost with it.
    if (links && store.db.query(`SELECT 1 FROM facts WHERE record_id IN (SELECT value FROM json_each(?1)) AND state IN ('current', 'past', 'refused', 'declined')
      AND (updated_at > ?2 OR learned_at > ?2 OR checked_at > ?2) LIMIT 1`).get(JSON.stringify(created.map((item) => item.id)), links.at)) throw new LumenError('record_changed', 409);
    const restored = removed.length ? history.undoDelete(removed) : [];
    const back = new Set(restored.map((record) => record.id));
    // [[Links]] that named the new record name the original again, also those made since.
    for (const item of created) if (back.has(item.from)) store.links.repoint(item.id, item.from);
    // Other links made since go to the originals too. A copy has nowhere to leave them, so it counts as changed.
    const place = new Map(created.map((item) => [item.id, item.from]));
    for (const item of created) for (const { sourceId, label } of store.links.relationsTo(item.id)) {
      if (place.has(sourceId)) continue;
      if (!back.has(item.from)) throw new LumenError('record_changed', 409);
      // The field of the other record cannot name the original, so the link stands by itself, as after a move.
      if (sourceId !== item.from) relationships.create({ sourceId, targetId: item.from, label: label.slice(0, RELATIONSHIP_LABEL_MAX) }, true);
    }
    for (const link of relationships.since([...place.keys()], links)) {
      const [sourceId, targetId] = [place.get(link.sourceId) ?? link.sourceId, place.get(link.targetId) ?? link.targetId];
      if ([link.sourceId, link.targetId].some((id) => place.has(id) && !back.has(place.get(id)!))) throw new LumenError('record_changed', 409);
      if (sourceId !== targetId && store.links.describe(sourceId) && store.links.describe(targetId)) {
        relationships.create({ sourceId, targetId, label: link.label, origin: link.origin, originRef: link.originRef }, true);
      }
    }
    const { undo } = history.deleteWithUndo(created.map((item) => item.id));
    for (const { id, version } of undo) tookPlace(store, version, history.latest(place.get(id)!));
    return restored;
  }).immediate();
}
