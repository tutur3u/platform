import type { Database } from 'bun:sqlite';
import { type Field, type RecordData, relationIds } from '../domain/fields';
import { parseWikilinks } from '../domain/wikilinks';
import { LumenError } from '../errors';

/** A record's title: the value of its collection's first field. Field keys are [a-z0-9_]. */
const TITLE = `json_extract(r.data, '$.' || json_extract(c.fields, '$[0].key'))`;

export interface LinkedRecord {
  id: string;
  collectionId: string;
  title: string;
}

type TitleRow = { id: string; collection_id: string; title: unknown };

const toLinkedRecord = (row: TitleRow): LinkedRecord => ({
  id: row.id, collectionId: row.collection_id, title: String(row.title ?? ''),
});

export interface RecordLinks {
  outgoing: { field: string; label: string; kind: 'relation' | 'wikilink'; record: LinkedRecord | null }[];
  incoming: { field: string; kind: 'relation' | 'wikilink'; record: LinkedRecord }[];
}

export interface Graph {
  nodes: { id: string; collectionId: string; title: string; degree: number }[];
  edges: { source: string; target: string; field: string }[];
  truncated: boolean;
}

interface LinkRow {
  field: string;
  label: string;
  target_id: string | null;
}

/**
 * Links between records, kept as an index of record data: relation field values and
 * [[wikilinks]] in text. A relation row's label is the target id; a wikilink's label is
 * its text, resolved to the record with that title. Once resolved, a wikilink keeps its
 * target by id, so renaming the target does not break it.
 */
export class LinkIndex {
  constructor(
    private readonly db: Database,
    private readonly now: () => number
  ) {}

  /** Ids in relation fields must name live records of the field's target collection. */
  checkRelations(fields: Field[], data: RecordData) {
    for (const field of fields) {
      if (field.type !== 'relation') continue;
      const ids = relationIds(data[field.key]);
      if (!ids.length) continue;
      const found = this.db
        .query(
          `SELECT COUNT(*) AS n FROM records WHERE deleted = 0 AND collection_id = ?
           AND id IN (${ids.map(() => '?').join(',')})`
        )
        .get(field.target ?? '', ...ids) as { n: number };
      if (found.n !== ids.length) {
        throw new LumenError('invalid_record', 400, `${field.label}: links to a record that does not exist`);
      }
    }
  }

  /** Rebuilds the outgoing links of one record from its data. */
  index(record: { id: string; collectionId: string; data: RecordData }, fields: Field[]) {
    const previous = this.db
      .query('SELECT field, label, target_id FROM links WHERE source_id = ?')
      .all(record.id) as LinkRow[];
    const keptRows = new Set<string>();
    const keep = (field: string, label: string) => keptRows.add(JSON.stringify([field, label]));
    const insert = this.db.query(
      `INSERT INTO links (source_id, field, label, target_id, created_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(source_id, field, label) DO UPDATE SET target_id = excluded.target_id
       WHERE links.target_id IS NOT excluded.target_id`
    );
    const time = this.now();
    for (const field of fields) {
      const value = record.data[field.key];
      if (field.type === 'relation') {
        for (const id of relationIds(value)) {
          if (!this.alive(id)) continue;
          keep(field.key, id);
          insert.run(record.id, field.key, id, id, time);
        }
      } else if ((field.type === 'text' || field.type === 'longtext') && typeof value === 'string' && value.includes('[[')) {
        for (const label of parseWikilinks(value)) {
          const kept = previous.find(
            (row) => row.field === field.key && row.label.toLowerCase() === label.toLowerCase() && row.target_id
          );
          const target = (kept?.target_id && this.alive(kept.target_id) ? kept.target_id : null) ?? this.resolve(label, record.collectionId, record.id);
          keep(field.key, label);
          insert.run(record.id, field.key, label, target, time);
        }
      }
    }
    const remove = this.db.query('DELETE FROM links WHERE source_id = ? AND field = ? AND label = ?');
    for (const row of previous) {
      if (!keptRows.has(JSON.stringify([row.field, row.label]))) remove.run(record.id, row.field, row.label);
    }
    // Links that were waiting for a record with this title now point to it.
    const title = this.titleOf(record.id);
    if (title) {
      this.db
        .query('UPDATE links SET target_id = ? WHERE target_id IS NULL AND lower(label) = lower(?) AND source_id != ?')
        .run(record.id, title, record.id);
    }
  }

  /** Reconnect relation fields after a batch restore, including sources that were not deleted. */
  reconnect(ids: string[]) {
    if (!ids.length) return;
    const rows = this.db.query(`
      SELECT r.id, r.data, c.fields FROM records r JOIN collections c ON c.id = r.collection_id
      WHERE r.deleted = 0 AND c.deleted = 0 AND EXISTS (
        SELECT 1 FROM json_each(c.fields) f WHERE json_extract(f.value, '$.type') = 'relation'
      )`).iterate() as Iterable<{ id: string; data: string; fields: string }>;
    const targets = new Set(ids);
    const insert = this.db.query(`
      INSERT OR IGNORE INTO links (source_id, field, label, target_id, created_at)
      VALUES (?, ?, ?, ?, ?)`);
    const now = this.now();
    for (const row of rows) {
      const data: RecordData = JSON.parse(row.data);
      for (const field of JSON.parse(row.fields) as Field[]) {
        if (field.type !== 'relation') continue;
        for (const target of relationIds(data[field.key])) {
          if (targets.has(target)) insert.run(row.id, field.key, target, target, now);
        }
      }
    }
  }

  /** A deleted record's links go; wikilinks to it become unresolved. */
  remove(id: string) {
    this.db.query('DELETE FROM links WHERE source_id = ? OR (target_id = ? AND label = ?)').run(id, id, id);
    this.db.query('UPDATE links SET target_id = NULL WHERE target_id = ?').run(id);
    this.db.query('DELETE FROM embeddings WHERE record_id = ?').run(id);
  }

  links(id: string): RecordLinks {
    const outgoing = this.db
      .query(
        `SELECT l.field, l.label, l.target_id, r.collection_id, ${TITLE} AS title
         FROM links l LEFT JOIN records r ON r.id = l.target_id AND r.deleted = 0
         LEFT JOIN collections c ON c.id = r.collection_id
         WHERE l.source_id = ? ORDER BY l.rowid`
      )
      .all(id) as (LinkRow & { collection_id: string | null; title: unknown })[];
    const incoming = this.db
      .query(
        `SELECT l.field, l.label, r.id, r.collection_id, ${TITLE} AS title
         FROM links l JOIN records r ON r.id = l.source_id AND r.deleted = 0
         JOIN collections c ON c.id = r.collection_id
         WHERE l.target_id = ? ORDER BY r.updated_at DESC LIMIT 200`
      )
      .all(id) as { field: string; label: string; id: string; collection_id: string; title: unknown }[];
    return {
      outgoing: outgoing.map((row) => ({
        field: row.field,
        label: row.label,
        kind: row.label === row.target_id ? 'relation' : 'wikilink',
        record:
          row.target_id && row.collection_id
            ? { id: row.target_id, collectionId: row.collection_id, title: String(row.title ?? '') }
            : null,
      })),
      incoming: incoming.map((row) => ({
        field: row.field,
        kind: row.label === id ? 'relation' : 'wikilink',
        record: { id: row.id, collectionId: row.collection_id, title: String(row.title ?? '') },
      })),
    };
  }

  /** Display details shared by links, related records and citations. */
  describe(id: string): LinkedRecord | null {
    const row = this.db.query(`
      SELECT r.id, r.collection_id, ${TITLE} AS title FROM records r JOIN collections c ON c.id = r.collection_id
      WHERE r.id = ? AND r.deleted = 0 AND c.deleted = 0
    `).get(id) as TitleRow | null;
    return row && toLinkedRecord(row);
  }

  /** Oldest first, including records with duplicate titles, for exact title matching. */
  titlesInOrder(collectionId: string): LinkedRecord[] {
    const rows = this.db.query(`
      SELECT r.id, r.collection_id, ${TITLE} AS title FROM records r JOIN collections c ON c.id = r.collection_id
      WHERE r.collection_id = ? AND r.deleted = 0 AND c.deleted = 0 ORDER BY r.created_at, r.rowid
    `).all(collectionId) as TitleRow[];
    return rows.map(toLinkedRecord);
  }

  /** Records whose title contains the text, for link pickers. */
  titles(query: string, collectionId?: string, limit = 20): LinkedRecord[] {
    const text = query.trim().slice(0, 200);
    const pattern = `%${text.replace(/[\\%_]/g, '\\$&')}%`;
    const rows = this.db
      .query(
        `SELECT r.id, r.collection_id, ${TITLE} AS title FROM records r JOIN collections c ON c.id = r.collection_id
         WHERE r.deleted = 0 AND c.deleted = 0 AND (? = '' OR r.collection_id = ?)
           AND CAST(${TITLE} AS TEXT) LIKE ? ESCAPE '\\'
         ORDER BY (lower(CAST(${TITLE} AS TEXT)) = lower(?)) DESC, r.updated_at DESC LIMIT ?`
      )
      .all(collectionId ?? '', collectionId ?? '', pattern, text, Math.min(Math.max(limit, 1), 5_000)) as TitleRow[];
    return rows.map(toLinkedRecord);
  }

  /** Records and their links; when there are more than `max`, the most linked first. */
  graph(collectionId?: string, max = 3_000): Graph {
    const rows = this.db
      .query(
        `SELECT r.id, r.collection_id, ${TITLE} AS title,
           (SELECT COUNT(*) FROM links l WHERE l.source_id = r.id OR l.target_id = r.id) AS degree
         FROM records r JOIN collections c ON c.id = r.collection_id
         WHERE r.deleted = 0 AND c.deleted = 0 AND (? = '' OR r.collection_id = ?)
         ORDER BY degree DESC, r.updated_at DESC LIMIT ?`
      )
      .all(collectionId ?? '', collectionId ?? '', max + 1) as { id: string; collection_id: string; title: unknown; degree: number }[];
    const truncated = rows.length > max;
    const nodes = rows.slice(0, max).map((row) => ({
      id: row.id,
      collectionId: row.collection_id,
      title: String(row.title ?? ''),
      degree: row.degree,
    }));
    const ids = new Set(nodes.map((node) => node.id));
    const edges = (
      this.db.query('SELECT source_id, target_id, field FROM links WHERE target_id IS NOT NULL').all() as {
        source_id: string;
        target_id: string;
        field: string;
      }[]
    )
      .filter((edge) => ids.has(edge.source_id) && ids.has(edge.target_id))
      .map((edge) => ({ source: edge.source_id, target: edge.target_id, field: edge.field }));
    return { nodes, edges, truncated };
  }

  /** Records linked to or from these, one hop, that are not among them. */
  neighbours(ids: string[], limit = 50): string[] {
    if (!ids.length) return [];
    const marks = ids.map(() => '?').join(',');
    const rows = this.db
      .query(
        `SELECT DISTINCT other FROM (
           SELECT target_id AS other FROM links WHERE source_id IN (${marks}) AND target_id IS NOT NULL
           UNION SELECT source_id AS other FROM links WHERE target_id IN (${marks})
           UNION SELECT target_id AS other FROM record_relationships WHERE status = 'active' AND source_id IN (${marks})
           UNION SELECT source_id AS other FROM record_relationships WHERE status = 'active' AND target_id IN (${marks})
         ) WHERE other NOT IN (${marks}) LIMIT ?`
      )
      .all(...ids, ...ids, ...ids, ...ids, ...ids, limit) as { other: string }[];
    return rows.map((row) => row.other).filter((id) => this.alive(id));
  }

  private alive(id: string) {
    return Boolean(this.db.query('SELECT 1 FROM records WHERE id = ? AND deleted = 0').get(id));
  }

  private titleOf(id: string): string | null {
    const row = this.db
      .query(`SELECT ${TITLE} AS title FROM records r JOIN collections c ON c.id = r.collection_id WHERE r.id = ?`)
      .get(id) as { title: unknown } | null;
    return typeof row?.title === 'string' && row.title.trim() ? row.title.trim() : null;
  }

  /** The record a [[label]] names: same title, this collection first, then the oldest. */
  private resolve(label: string, collectionId: string, self: string): string | null {
    const row = this.db
      .query(
        `SELECT r.id FROM records r JOIN collections c ON c.id = r.collection_id
         WHERE r.deleted = 0 AND c.deleted = 0 AND r.id != ? AND lower(CAST(${TITLE} AS TEXT)) = lower(?)
         ORDER BY (r.collection_id = ?) DESC, r.created_at LIMIT 1`
      )
      .get(self, label, collectionId) as { id: string } | null;
    return row?.id ?? null;
  }
}

