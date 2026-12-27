import type { Store, StoredRecord } from '../db/store';
import type { Field, RecordData } from '../domain/fields';
import { buildOutlineTree, type OutlineNode } from '../retrieval/outline-tree';

/** Every heading of a text with the ones above it, in order. A place among them stands for its words. */
export function headings(text: string): string[][] {
  const paths: string[][] = [];
  const visit = (node: OutlineNode) => { for (const child of node.children) { paths.push(child.path); visit(child); } };
  visit(buildOutlineTree(text).root);
  return paths;
}

interface Version { data: string; collectionId: string }
interface Fact { value: string; state: string; at: number }
/** The values of a record as texts. A yes or no says nothing by itself. */
export const valuesOf = (data: RecordData) => Object.values(data).filter((value) => value !== null && value !== undefined && typeof value !== 'boolean').map(String);

/** Reads records as they were when they were sent. `still`: nothing is written while this is used, so the newest version is looked up once. */
export function storedVersions(store: Store, still = false) {
  const newest = store.db.query('SELECT id, ts FROM record_versions WHERE record_id = ? ORDER BY id DESC LIMIT 1');
  const one = store.db.query('SELECT data, collection_id AS collectionId, ts FROM record_versions WHERE id = ? AND record_id = ? AND deleted = 0');
  const row = store.db.query('SELECT 1 FROM records WHERE id = ?');
  const then = store.db.query('SELECT id FROM record_versions WHERE record_id = ? AND ts <= ? ORDER BY id DESC LIMIT 1');
  const all = store.db.query('SELECT data, collection_id AS collectionId FROM record_versions WHERE record_id = ? AND id >= ? AND deleted = 0');
  const facts = store.db.query('SELECT value, state, updated_at AS at FROM facts WHERE record_id = ?');
  const fields = new Map<string, Field[]>();
  const fieldsOf = (id: string) => {
    let found = fields.get(id);
    if (!found) fields.set(id, found = store.getCollection(id).fields);
    return found;
  };
  const first = store.db.query("SELECT json_extract(fields, '$[0].key') AS key FROM collections WHERE id = ?");
  /** Facts a person decided against. Few, so they are read once. */
  let refused: Map<string, Fact[]> | undefined;
  const refusedOf = (id: string) => {
    if (!refused) {
      refused = new Map();
      for (const fact of store.db.query("SELECT record_id AS id, value, state, updated_at AS at FROM facts WHERE state = 'refused'").all() as (Fact & { id: string })[]) refused.set(fact.id, [...refused.get(fact.id) ?? [], fact]);
    }
    return refused.get(id) ?? [];
  };
  /** What connections between two records were called that are gone or have another name now. Read once too. */
  let parted: { source: string; target: string; label: string; at: number }[] | undefined;
  const known = new Map<string, { id: number; ts: number } | null>();
  const last = (id: string) => {
    if (!still) return newest.get(id) as { id: number; ts: number } | null;
    if (!known.has(id)) known.set(id, newest.get(id) as { id: number; ts: number } | null);
    return known.get(id)!;
  };
  const latest = (id: string) => last(id)?.id ?? 0;
  return {
    latest,
    /** Nothing when that version is gone: then the record is not written, and the next question sends it again. */
    read(id: string, version: number, now: StoredRecord): StoredRecord | null {
      if (latest(id) === version) return now;
      const row = one.get(version, id) as { data: string; collectionId: string; ts: number } | null;
      return row && row.collectionId === now.collectionId ? { ...now, data: JSON.parse(row.data) as RecordData, updatedAt: row.ts } : null;
    },
    same(record: StoredRecord, version: number) {
      const row = one.get(version, record.id) as { data: string } | null;
      return row !== null && row.data === JSON.stringify(record.data);
    },
    title: (record: Pick<StoredRecord, 'collectionId' | 'data'>) => String(record.data[fieldsOf(record.collectionId)[0]!.key] ?? ''),
    relations: (collectionId: string) => fieldsOf(collectionId).filter((field) => field.type === 'relation'),
    /** Whether anything is left of it. A record that was deleted for good has no row. */
    exists: (id: string) => row.get(id) !== null,
    /** The version a record had at a moment. */
    at(id: string, ts: number) {
      const found = still ? last(id) : null;
      return found && found.ts <= ts ? found.id : (then.get(id, ts) as { id: number } | null)?.id ?? 0;
    },
    /** What it holds now, with its facts, as texts. */
    now: (record: StoredRecord) => [...valuesOf(record.data), ...(facts.all(record.id) as Fact[]).flatMap(({ value, state }) => state === 'current' || state === 'past' ? [value] : [])],
    /** All it ever held, with every fact. */
    ever: (id: string) => [...(all.all(id, 0) as Version[]).flatMap(({ data }) => valuesOf(JSON.parse(data) as RecordData)), ...(facts.all(id) as Fact[]).map(({ value }) => value)],
    /** Every name it had, also when its dataset is gone. */
    names: (id: string) => (all.all(id, 0) as Version[]).flatMap(({ data, collectionId }) => {
      const name = (JSON.parse(data) as RecordData)[(first.get(collectionId) as { key: string } | null)?.key ?? ''];
      return name ? [String(name)] : [];
    }),
    /** What it held from a version on. */
    since: (id: string, version: number) => (all.all(id, version) as Version[]).map(({ data }) => JSON.parse(data) as RecordData),
    /** Those among these records that were still there at a moment. */
    parted(ids: ReadonlyMap<string, unknown>, ts: number) {
      parted ??= store.db.query(`SELECT source_id AS source, target_id AS target, label, ts AS at FROM link_versions v WHERE active = 0 AND field = '~' || label AND label != ''
        AND NOT EXISTS (SELECT 1 FROM record_relationships r WHERE r.source_id = v.source_id AND r.target_id = v.target_id AND r.label = v.label AND r.status = 'active')`).all() as NonNullable<typeof parted>;
      return parted.filter(({ source, target, at }) => at >= ts && ids.has(source) && ids.has(target));
    },
    /** What the connections among these records are called, with both of their ends. */
    called: (ids: Iterable<string>) => store.db.query(`SELECT source_id AS source, target_id AS target, label FROM record_relationships
      WHERE status = 'active' AND label != '' AND source_id IN (SELECT value FROM json_each(?1)) AND target_id IN (SELECT value FROM json_each(?1))`)
      .all(JSON.stringify([...ids])) as { source: string; target: string; label: string }[],
    /** The facts a person decided against after a moment. */
    refused: (id: string, ts: number) => refusedOf(id).flatMap(({ value, at }) => at >= ts ? [value] : []),
  };
}
