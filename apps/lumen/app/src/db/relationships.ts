import type { Database } from 'bun:sqlite';
import { randomUUID } from 'node:crypto';
import { LumenError } from '../errors';
import { redactStoredText } from '../secrets/redact';
import type { LinkedRecord, LinkIndex } from './links';

export type RelationshipOrigin = 'user' | 'suggestion' | 'learning';
export const RELATIONSHIP_LABEL_MAX = 60;
/** The most direct relationships one record may hold, so a runaway loop stays bounded. */
export const RELATIONSHIPS_PER_RECORD = 500;

export interface Relationship {
  id: string;
  sourceId: string;
  targetId: string;
  label: string;
  origin: RelationshipOrigin;
  originRef: string | null;
  status: 'active' | 'removed';
  createdAt: number;
  updatedAt: number;
}

export interface LinkMark { row: number; at: number }

/** A relationship seen from one record: the other end, and which way it points. */
export interface RecordRelationship extends Relationship {
  direction: 'out' | 'in';
  record: LinkedRecord;
}

type Row = {
  id: string; source_id: string; target_id: string; label: string; origin: RelationshipOrigin;
  origin_ref: string | null; status: 'active' | 'removed'; created_at: number; updated_at: number;
};

const toRelationship = (row: Row): Relationship => ({
  id: row.id, sourceId: row.source_id, targetId: row.target_id, label: row.label, origin: row.origin,
  originRef: row.origin_ref, status: row.status, createdAt: row.created_at, updatedAt: row.updated_at,
});

/** One line of plain text: no control characters, single spaces, bounded. */
export function cleanLabel(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw new LumenError('invalid_request');
  const text = value.replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim();
  if (text.length > RELATIONSHIP_LABEL_MAX) throw new LumenError('invalid_request', 400, `A label has at most ${RELATIONSHIP_LABEL_MAX} characters`);
  return redactStoredText(text);
}

/**
 * Links the user makes between any two records, with an optional label, beside the
 * link index of relation fields and [[wikilinks]]. Both ends must be live records.
 */
export class RelationshipStore {
  constructor(
    private readonly db: Database,
    private readonly links: LinkIndex,
    private readonly now: () => number = Date.now
  ) {}

  /** Null when there is none, such as after one of its records was deleted for good. */
  find(id: string): Relationship | null {
    const row = this.db.query('SELECT * FROM record_relationships WHERE id = ?').get(id) as Row | null;
    return row && toRelationship(row);
  }

  get(id: string): Relationship {
    const found = this.find(id);
    if (!found) throw new LumenError('not_found', 404);
    return found;
  }

  /** Active relationships of a record whose other end is a live record, newest first. */
  forRecord(id: string): RecordRelationship[] {
    const rows = this.db.query(`
      SELECT * FROM record_relationships WHERE status = 'active' AND (source_id = ? OR target_id = ?)
      ORDER BY created_at DESC, rowid DESC LIMIT ${RELATIONSHIPS_PER_RECORD}`).all(id, id) as Row[];
    return rows.flatMap((row) => {
      const out = row.source_id === id;
      const record = this.links.describe(out ? row.target_id : row.source_id);
      return record ? [{ ...toRelationship(row), direction: out ? 'out' as const : 'in' as const, record }] : [];
    });
  }

  /** Whether two records are linked in either direction, by a field, a [[link]] or directly. */
  linked(a: string, b: string): boolean {
    return this.indexed(a, b) || Boolean(this.db.query(`
      SELECT 1 FROM record_relationships WHERE status = 'active'
        AND ((source_id = ? AND target_id = ?) OR (source_id = ? AND target_id = ?)) LIMIT 1`).get(a, b, b, a));
  }

  /**
   * Links two records. The same pair with the same label (either direction) is one
   * relationship: an active one is returned as it is, a removed one comes back.
   * An unlabelled link between records a field or [[link]] already connects is refused.
   * With `waiting`, an end may be a deleted record: the link shows when that one comes back.
   */
  create(input: { sourceId: unknown; targetId: unknown; label?: unknown; origin?: RelationshipOrigin; originRef?: string | null }, importing = false, waiting = false) {
    const sourceId = typeof input.sourceId === 'string' ? input.sourceId : '';
    const targetId = typeof input.targetId === 'string' ? input.targetId : '';
    if (!sourceId || !targetId || sourceId === targetId) throw new LumenError('invalid_request');
    const label = cleanLabel(input.label);
    return this.db.transaction(() => {
      const there = (id: string) => waiting ? this.kept(id) : Boolean(this.links.describe(id));
      if (!there(sourceId) || !there(targetId)) throw new LumenError('not_found', 404);
      const same = this.same(sourceId, targetId, label);
      if (same?.status === 'active') return { relationship: same, created: false };
      if (!importing && !label && !same && this.indexed(sourceId, targetId)) throw new LumenError('link_exists', 409);
      const time = this.now();
      if (same) {
        this.db.query("UPDATE record_relationships SET status = 'active', updated_at = max(updated_at + 1, ?) WHERE id = ?").run(time, same.id);
        return { relationship: this.get(same.id), created: true };
      }
      const count = this.db.query(`SELECT COUNT(*) AS n FROM record_relationships WHERE status = 'active' AND source_id = ?`)
        .get(sourceId) as { n: number };
      if (count.n >= RELATIONSHIPS_PER_RECORD) throw new LumenError('limit_reached', 400, `${RELATIONSHIPS_PER_RECORD} links`);
      const id = randomUUID();
      this.db.query(`
        INSERT INTO record_relationships (id, source_id, target_id, label, origin, origin_ref, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)`).run(id, sourceId, targetId, label, input.origin ?? 'user', input.originRef ?? null, time, time);
      return { relationship: this.get(id), created: true };
    })();
  }

  /** Whether Lumen still has the record, deleted or not. One that was deleted for good is gone. */
  kept(id: string) { return Boolean(this.db.query('SELECT 1 FROM records WHERE id = ?').get(id)); }

  /**
   * Repeats the active links of replaced records on the records that take their place, also those to a
   * deleted record. The old rows stay as they are, unseen while their record is deleted, so bringing it back brings them back.
   * One that was changed since it was made still counts as changed.
   */
  carry(moved: ReadonlyMap<string, string>) {
    const rows = this.db.query(`
      SELECT * FROM record_relationships WHERE status = 'active' AND (source_id IN (SELECT value FROM json_each(?1)) OR target_id IN (SELECT value FROM json_each(?1)))
      ORDER BY created_at, rowid`).all(JSON.stringify([...moved.keys()])) as Row[];
    const insert = this.db.query(`
      INSERT INTO record_relationships (id, source_id, target_id, label, origin, origin_ref, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)`);
    const time = this.now();
    for (const row of rows) {
      const [source, target] = [moved.get(row.source_id) ?? row.source_id, moved.get(row.target_id) ?? row.target_id];
      if (!this.kept(source) || !this.kept(target) || this.same(source, target, row.label)) continue;
      insert.run(randomUUID(), source, target, row.label, row.origin, row.origin_ref, time, time + Number(row.updated_at > row.created_at));
    }
  }

  /** Tells links made later from those made until now: by row, and by time because compacting the file can number rows anew. */
  mark(): LinkMark {
    const { row } = this.db.query('SELECT coalesce(max(rowid), 0) AS row FROM record_relationships').get() as { row: number };
    return { row, at: this.now() };
  }

  /** Active links of these records that somebody made after `mark`, or has changed since they were made. */
  since(ids: string[], mark?: LinkMark): Relationship[] {
    return (this.db.query(`
      SELECT * FROM record_relationships WHERE status = 'active' AND (rowid > ?2 OR created_at > ?3 OR updated_at > created_at)
        AND (source_id IN (SELECT value FROM json_each(?1)) OR target_id IN (SELECT value FROM json_each(?1)))
      ORDER BY rowid`).all(JSON.stringify(ids), mark?.row ?? Number.MAX_SAFE_INTEGER, mark?.at ?? Number.MAX_SAFE_INTEGER) as Row[]).map(toRelationship);
  }

  relabel(id: string, value: unknown): Relationship {
    const label = cleanLabel(value);
    return this.db.transaction(() => {
      const current = this.get(id);
      if (current.status !== 'active') throw new LumenError('not_found', 404);
      const same = this.same(current.sourceId, current.targetId, label);
      if (same && same.id !== id && same.status === 'active') throw new LumenError('link_exists', 409);
      this.db.query('UPDATE record_relationships SET label = ?, updated_at = max(updated_at + 1, ?) WHERE id = ?').run(label, this.now(), id);
      return this.get(id);
    })();
  }

  /** Hides a relationship; the row stays so `restore` brings back the same one. */
  remove(id: string, expectedRevision?: number): Relationship {
    const current = this.get(id);
    if (expectedRevision !== undefined && (expectedRevision !== current.updatedAt || current.status !== 'active')) {
      throw new LumenError('learning_stale', 409);
    }
    this.db.query("UPDATE record_relationships SET status = 'removed', updated_at = max(updated_at + 1, ?) WHERE id = ?").run(this.now(), id);
    return this.get(id);
  }

  restore(id: string): Relationship {
    return this.db.transaction(() => {
      const current = this.get(id);
      if (current.status === 'active') return current;
      if (!this.links.describe(current.sourceId) || !this.links.describe(current.targetId)) throw new LumenError('not_found', 404);
      const same = this.same(current.sourceId, current.targetId, current.label);
      if (same && same.id !== id && same.status === 'active') return same;
      this.db.query("UPDATE record_relationships SET status = 'active', updated_at = max(updated_at + 1, ?) WHERE id = ?").run(this.now(), id);
      return this.get(id);
    })();
  }

  /** Active relationships between live records, for the graph; one collection's when given. */
  edges(collectionId?: string, max = 20_000) {
    const rows = this.db.query(`
      SELECT rr.id, rr.source_id, rr.target_id, rr.label FROM record_relationships rr
      JOIN records s ON s.id = rr.source_id AND s.deleted = 0
      JOIN records t ON t.id = rr.target_id AND t.deleted = 0
      WHERE rr.status = 'active' AND (? = '' OR (s.collection_id = ? AND t.collection_id = ?))
      ORDER BY rr.created_at LIMIT ?`).all(collectionId ?? '', collectionId ?? '', collectionId ?? '', max) as
      { id: string; source_id: string; target_id: string; label: string }[];
    return rows.map((row) => ({ id: row.id, source: row.source_id, target: row.target_id, label: row.label }));
  }

  private indexed(a: string, b: string) {
    return Boolean(this.db.query(`
      SELECT 1 FROM links WHERE (source_id = ? AND target_id = ?) OR (source_id = ? AND target_id = ?) LIMIT 1`).get(a, b, b, a));
  }

  /** The relationship of this pair and label, either direction; an active one first. */
  wasRemoved(a: string, b: string, label: string) {
    return this.same(a, b, cleanLabel(label))?.status === 'removed';
  }

  private same(a: string, b: string, label: string): Relationship | null {
    const row = this.db.query(`
      SELECT * FROM record_relationships
      WHERE ((source_id = ? AND target_id = ?) OR (source_id = ? AND target_id = ?)) AND lower(label) = lower(?)
      ORDER BY status = 'active' DESC, updated_at DESC LIMIT 1`).get(a, b, b, a, label) as Row | null;
    return row && toRelationship(row);
  }
}
