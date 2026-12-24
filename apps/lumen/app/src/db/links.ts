import type { Database } from 'bun:sqlite';
import { type Field, type RecordData, relationIds } from '../domain/fields';
import { beyondEnglish, likeText, plainText, sameText } from '../domain/same-text';
import { parseWikilinks } from '../domain/wikilinks';
import { LumenError } from '../errors';
import { ORGANIZATION, PROFILES } from '../mind/types';
import { TitleLookup } from './title-lookup';

/** A record's title: the value of its collection's first field. Field keys are [a-z0-9_]. */
const TITLE = `json_extract(r.data, '$.' || json_extract(c.fields, '$[0].key'))`;

export interface LinkedRecord {
  id: string;
  collectionId: string;
  title: string;
}

type TitleRow = { id: string; collection_id: string; title: unknown };

const linkKey = (field: string, label: string) => JSON.stringify([field, label]);
const toLinkedRecord = (row: TitleRow): LinkedRecord => ({
  id: row.id, collectionId: row.collection_id, title: String(row.title ?? ''),
});

/** The most connections that lead to one record, the newest first. */
export const INCOMING = 200;

export interface RecordLinks {
  outgoing: { field: string; label: string; kind: 'relation' | 'wikilink'; record: LinkedRecord | null }[];
  incoming: { field: string; kind: 'relation' | 'wikilink'; record: LinkedRecord }[];
}

export interface Graph {
  nodes: {
    id: string; collectionId: string; title: string; degree: number;
    /** The value of the collection's status field, its first date field, and when the record last changed. */
    status?: string; date?: string; updatedAt?: number;
    /** The words of the collection's tags field. */
    tags?: string[];
  }[];
  edges: { source: string; target: string; field: string }[];
  truncated: boolean;
}

/** The tags in a text field: split at commas, semicolons, lines and hash signs, each word once. */
export function parseTags(text: string): string[] {
  const seen = new Map<string, string>();
  for (const part of text.slice(0, 2_000).split(/[,;\n]|(?:^|\s)#/)) {
    const tag = part.trim().replace(/^#/, '').slice(0, 60);
    if (tag && !seen.has(tag.toLowerCase())) seen.set(tag.toLowerCase(), tag);
  }
  return [...seen.values()].slice(0, 20);
}

/**
 * Entries in a history that one piece of work wrote, from the first to the last. When others wrote in between, `parts` names
 * those that belong to the work.
 */
export interface Span { from: number; to: number; parts?: [from: number, to: number][] }
export const within = ({ from, to, parts }: Span, id: number) => id >= from && id <= to && (!parts || parts.some(([first, last]) => id >= first && id <= last));

interface LinkRow {
  field: string;
  label: string;
  target_id: string | null;
}

/** A link that led to a record, by the entry that ended it. */
interface TakenLink { id: number; source_id: string; field: string; label: string; target_id: string }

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

  private lookup?: TitleLookup;
  /** Where the [[links]] of the record that is being brought back led, by field and label. */
  private led?: ReadonlyMap<string, string>;

  /** Keeps titles in memory while `work` adds many records. Only inside a transaction, so nothing else can change them. */
  adding<T>(work: () => T): T {
    if (this.lookup) return work();
    this.lookup = new TitleLookup(this.db, TITLE);
    try {
      return work();
    } finally {
      this.lookup = undefined;
    }
  }

  /**
   * While `work` brings one record back, its [[links]] lead where they did. One that led to a record that is still
   * away waits for it, and is not given to another record of the same title.
   */
  returning<T>(led: ReadonlyMap<string, string>, work: () => T): T {
    this.led = led;
    try {
      return work();
    } finally {
      this.led = undefined;
    }
  }

  /**
   * Ids in relation fields must name live records of the field's target collection. The organization of earlier versions was
   * a profile, so a field for profiles still takes it.
   */
  checkRelations(fields: Field[], data: RecordData, before: RecordData = {}) {
    for (const field of fields) {
      if (field.type !== 'relation') continue;
      // A record that was deleted or moved since must not stop other fields from being saved.
      const old = new Set(relationIds(before[field.key]));
      const ids = relationIds(data[field.key]).filter((id) => !old.has(id));
      if (!ids.length) continue;
      const found = this.db
        .query(
          `SELECT COUNT(*) AS n FROM records WHERE deleted = 0 AND (collection_id = ? OR id = ?)
           AND id IN (${ids.map(() => '?').join(',')})`
        )
        .get(field.target ?? '', field.target === PROFILES ? ORGANIZATION : '', ...ids) as { n: number };
      if (found.n !== ids.length) {
        throw new LumenError('invalid_record', 400, `${field.label}: links to a record that does not exist`);
      }
    }
  }

  /** Rebuilds the outgoing links of one record from its data. */
  index(record: { id: string; collectionId: string; data: RecordData }, fields: Field[]) {
    this.lookup?.wrote(record.id);
    const previous = this.db
      .query('SELECT field, label, target_id FROM links WHERE source_id = ?')
      .all(record.id) as LinkRow[];
    const keptRows = new Set<string>();
    const keep = (field: string, label: string) => keptRows.add(linkKey(field, label));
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
            (row) => row.field === field.key && sameText(row.label, label) && row.target_id
          );
          const led = this.led?.get(linkKey(field.key, label));
          const target = (kept?.target_id && this.alive(kept.target_id) ? kept.target_id : null)
            ?? (led ? this.alive(led) ? led : null : this.resolve(label, record.collectionId, record.id));
          keep(field.key, label);
          insert.run(record.id, field.key, label, target, time);
        }
      }
    }
    const remove = this.db.query('DELETE FROM links WHERE source_id = ? AND field = ? AND label = ?');
    for (const row of previous) {
      if (!keptRows.has(linkKey(row.field, row.label))) remove.run(record.id, row.field, row.label);
    }
    // Links that were waiting for a record with this title now point to it.
    const title = this.titleOf(record.id);
    if (title) {
      const waiting = this.db.query("SELECT source_id, field, label FROM links WHERE target_id IS NULL AND source_id != ? AND label LIKE ? ESCAPE '\\'")
        .all(record.id, likeText(title)) as { source_id: string; field: string; label: string }[];
      const point = this.db.query('UPDATE links SET target_id = ? WHERE source_id = ? AND field = ? AND label = ?');
      for (const row of waiting) if (sameText(row.label, title)) point.run(record.id, row.source_id, row.field, row.label);
    }
  }

  /** Reconnect links after a batch restore, including sources that were not deleted. With `waiting`, only links that lead nowhere now. */
  reconnect(ids: string[], waiting = false) {
    if (!ids.length) return;
    this.recall(ids, waiting);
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

  /**
   * Points [[links]] from and to restored records at what they named before the deletion. The title
   * alone would miss a target that was renamed, so this follows the link history by id.
   */
  private recall(ids: string[], waiting: boolean) {
    const rows = this.db.query(`
      SELECT l.source_id, l.field, l.label, l.target_id, (SELECT v.target_id FROM link_versions v
        WHERE v.source_id = l.source_id AND v.field = l.field AND v.label = l.label AND v.active = 0 ORDER BY v.id DESC LIMIT 1) AS before
      FROM links l WHERE l.target_id IS NULL OR (NOT ?2 AND l.label != l.target_id AND l.source_id IN (SELECT value FROM json_each(?1)))
    `).all(JSON.stringify(ids), waiting) as (LinkRow & { source_id: string; before: string | null })[];
    const restored = new Set(ids);
    const point = this.db.query('UPDATE links SET target_id = ? WHERE source_id = ? AND field = ? AND label = ?');
    for (const row of rows) {
      if (!row.before || row.before === row.target_id || !(restored.has(row.source_id) || restored.has(row.before)) || !this.alive(row.before)) continue;
      point.run(row.before, row.source_id, row.field, row.label);
    }
  }

  /** The newest entry in the history of links. What one transaction takes away lies between two of these. */
  lastVersion() {
    return (this.db.query('SELECT coalesce(max(id), 0) AS id FROM link_versions').get() as { id: number }).id;
  }

  /**
   * Of these entries, those the span took away, and for each link only the first: when others wrote in between, it may have
   * been given to another record and taken from that one too.
   */
  private taken(rows: readonly TakenLink[], span: Span) {
    const own = rows.filter((row) => within(span, row.id));
    if (!span.parts) return own;
    const all = this.db.query('SELECT id FROM link_versions WHERE source_id = ? AND field = ? AND label = ? AND active = 0 AND id BETWEEN ? AND ? ORDER BY id');
    return own.filter((row) => (all.all(row.source_id, row.field, row.label, span.from, span.to) as { id: number }[]).find(({ id }) => within(span, id))?.id === row.id);
  }

  /** Where the [[links]] of a record led before the entries of `span` took them away. */
  ledFrom(id: string, span: Span): ReadonlyMap<string, string> {
    const rows = this.db.query('SELECT id, source_id, field, label, target_id FROM link_versions WHERE source_id = ? AND active = 0 AND label != target_id AND id BETWEEN ? AND ?')
      .all(id, span.from, span.to) as TakenLink[];
    return new Map(this.taken(rows, span).map((row) => [linkKey(row.field, row.label), row.target_id]));
  }

  /** Whether somebody took this [[link]] out of its text and wrote it again after version `since`. Then it leads where they meant. */
  private anew({ source_id, field, label }: TakenLink, since: number) {
    const written = this.db.query('SELECT json_extract(data, ?) AS text FROM record_versions WHERE record_id = ? AND id > ? AND deleted = 0').all(`$.${field}`, source_id, since) as { text: unknown }[];
    return written.some(({ text }) => !parseWikilinks(String(text ?? '')).some((other) => sameText(other, label)));
  }

  /**
   * Links from and to these records that the entries of `span` took away lead there again, where the text or field still says
   * so. A [[link]] that somebody wrote anew after version `since` stays where it is.
   */
  leadBack(ids: readonly string[], span: Span, since: number) {
    const rows = this.taken(this.db.query(`
      SELECT id, source_id, field, label, target_id FROM link_versions WHERE target_id IN (SELECT value FROM json_each(?1)) AND active = 0 AND id BETWEEN ?2 AND ?3
      UNION SELECT id, source_id, field, label, target_id FROM link_versions WHERE source_id IN (SELECT value FROM json_each(?1)) AND active = 0 AND id BETWEEN ?2 AND ?3`)
      .all(JSON.stringify(ids), span.from, span.to) as TakenLink[], span);
    const elsewhere = this.db.query('SELECT 1 FROM links WHERE source_id = ? AND field = ? AND label = ? AND target_id IS NOT ?');
    const point = this.db.query('UPDATE links SET target_id = ? WHERE source_id = ? AND field = ? AND label = ?');
    const data = this.db.query('SELECT json_extract(data, ?) AS value FROM records WHERE id = ?');
    const insert = this.db.query('INSERT OR IGNORE INTO links (source_id, field, label, target_id, created_at) VALUES (?, ?, ?, ?, ?)');
    for (const row of rows) {
      if (!this.alive(row.source_id) || !this.alive(row.target_id)) continue;
      if (row.label !== row.target_id) {
        if (elsewhere.get(row.source_id, row.field, row.label, row.target_id) && !this.anew(row, since)) point.run(row.target_id, row.source_id, row.field, row.label);
      } else if (relationIds((data.get(`$.${row.field}`, row.source_id) as { value: RecordData[string] }).value).includes(row.target_id)) insert.run(row.source_id, row.field, row.label, row.target_id, this.now());
    }
  }

  /**
   * [[Links]] to these records that the entries of `span` took away, and that went to another record of the same title while
   * theirs was away, lead back. One that somebody took out of its text and wrote again after version `since` stays where it is.
   */
  leadStrays(targets: readonly string[], span: Span, since: number) {
    const rows = this.taken(this.db.query(`
      SELECT v.id, v.source_id, v.field, v.label, v.target_id FROM link_versions v
      JOIN links l ON l.source_id = v.source_id AND l.field = v.field AND l.label = v.label AND l.target_id IS NOT v.target_id
      WHERE v.target_id IN (SELECT value FROM json_each(?1)) AND v.label != v.target_id AND v.active = 0 AND v.id BETWEEN ?2 AND ?3`)
      .all(JSON.stringify(targets), span.from, span.to) as TakenLink[], span);
    const point = this.db.query('UPDATE links SET target_id = ? WHERE source_id = ? AND field = ? AND label = ?');
    for (const row of rows) if (this.alive(row.target_id) && !this.anew(row, since)) point.run(row.target_id, row.source_id, row.field, row.label);
  }

  /** [[Links]] of these records that waited for a record which does not come back are looked up by title, as in any other text. */
  stopWaiting(ids: readonly string[], span: Span) {
    const rows = (this.db.query(`
      SELECT v.id, l.source_id, l.field, l.label, r.collection_id FROM links l JOIN records r ON r.id = l.source_id AND r.deleted = 0
      JOIN link_versions v ON v.source_id = l.source_id AND v.field = l.field AND v.label = l.label AND v.active = 0 AND v.id BETWEEN ?2 AND ?3
      WHERE l.target_id IS NULL AND l.source_id IN (SELECT value FROM json_each(?1))`)
      .all(JSON.stringify(ids), span.from, span.to) as { id: number; source_id: string; field: string; label: string; collection_id: string }[]).filter((row) => within(span, row.id));
    const point = this.db.query('UPDATE links SET target_id = ? WHERE source_id = ? AND field = ? AND label = ?');
    this.adding(() => {
      for (const row of rows) {
        const target = this.resolve(row.label, row.collection_id, row.source_id);
        if (target) point.run(target, row.source_id, row.field, row.label);
      }
    });
  }

  /** Gives a converted record the targets its [[links]] had, also where the title alone names another record. */
  carry(from: string, to: string, moved: ReadonlyMap<string, string>) {
    const rows = this.db.query('SELECT field, label, target_id FROM links WHERE source_id = ? AND target_id IS NOT NULL AND target_id != label')
      .all(from) as { label: string; target_id: string }[];
    const point = this.db.query(`UPDATE links SET target_id = ?1 WHERE source_id = ?2 AND lower(label) = lower(?3)
      AND target_id IS NOT label AND target_id IS NOT ?1`);
    for (const row of rows) {
      const target = moved.get(row.target_id) ?? row.target_id;
      if (target !== to) point.run(target, to, row.label);
    }
  }

  /** Every [[link]] that found its record. */
  words() {
    return this.db.query('SELECT source_id AS source, label, target_id AS target FROM links WHERE target_id IS NOT NULL AND label != target_id ORDER BY rowid')
      .all() as { source: string; label: string; target: string }[];
  }

  /** Points the [[links]] of one record at the records chosen for their words. Words without a choice stay as they are. */
  pointWords(id: string, choose: (label: string) => string | undefined) {
    const rows = this.db.query('SELECT field, label, target_id FROM links WHERE source_id = ? AND target_id IS NOT label').all(id) as LinkRow[];
    const point = this.db.query('UPDATE links SET target_id = ? WHERE source_id = ? AND field = ? AND label = ?');
    for (const row of rows) {
      const target = choose(row.label);
      if (target && target !== row.target_id) point.run(target, id, row.field, row.label);
    }
  }

  /** Points the [[links]] of other records at the record that takes this one's place. */
  repoint(from: string, to: string, except: ReadonlyMap<string, string> = new Map()) {
    this.db.query(`UPDATE links SET target_id = ?1 WHERE target_id = ?2 AND label != ?2 AND source_id != ?1
      AND source_id NOT IN (SELECT value FROM json_each(?3))`).run(to, from, JSON.stringify([...except.keys()]));
  }

  /** Relation fields of live records that name this record, with the field's name. */
  relationsTo(id: string) {
    return this.db.query(`
      SELECT l.source_id AS sourceId, coalesce((SELECT json_extract(f.value, '$.label') FROM json_each(c.fields) f
        WHERE json_extract(f.value, '$.key') = l.field), '') AS label
      FROM links l JOIN records r ON r.id = l.source_id AND r.deleted = 0 JOIN collections c ON c.id = r.collection_id
      WHERE l.target_id = ?1 AND l.label = ?1`).all(id) as { sourceId: string; label: string }[];
  }

  /** A deleted record's links go; wikilinks to it become unresolved. */
  remove(id: string) {
    this.lookup?.forget();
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
         WHERE l.target_id = ? ORDER BY r.updated_at DESC LIMIT ${INCOMING}`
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

  /** Records whose title contains the text, for link pickers. Those for profiles know the organization of earlier versions too. */
  titles(query: string, collectionId?: string, limit = 20): LinkedRecord[] {
    const text = query.trim().slice(0, 200);
    const most = Math.min(Math.max(limit, 1), 5_000);
    const other = beyondEnglish(text);
    const rows = this.db
      .query(
        `SELECT r.id, r.collection_id, ${TITLE} AS title FROM records r JOIN collections c ON c.id = r.collection_id
         WHERE r.deleted = 0 AND c.deleted = 0 AND (? = '' OR r.collection_id = ? OR r.id = ?)
           AND CAST(${TITLE} AS TEXT) LIKE ? ESCAPE '\\'
         ORDER BY (lower(CAST(${TITLE} AS TEXT)) = lower(?)) DESC, r.updated_at DESC LIMIT ?`
      )
      .all(collectionId ?? '', collectionId ?? '', collectionId === PROFILES ? ORGANIZATION : '', `%${likeText(text)}%`, text, other ? -1 : most) as TitleRow[];
    const found = rows.map(toLinkedRecord);
    if (!other) return found;
    const wanted = plainText(text);
    const matches = found.filter((record) => plainText(record.title).includes(wanted));
    return [...matches.filter((record) => sameText(record.title, text)), ...matches.filter((record) => !sameText(record.title, text))].slice(0, most);
  }

  /** Records and their links; when there are more than `max`, those in `first` and then the most linked. */
  graph(collectionId?: string, max = 3_000, first: string[] = []): Graph {
    const rows = this.db
      .query(
        `SELECT r.id, r.collection_id, ${TITLE} AS title, r.updated_at,
           json_extract(r.data, '$.' || (SELECT json_extract(value, '$.key') FROM json_each(c.fields)
             WHERE json_extract(value, '$.type') = 'choice' AND json_extract(value, '$.key') IN ('status', 'state', 'stage') LIMIT 1)) AS status,
           json_extract(r.data, '$.' || (SELECT json_extract(value, '$.key') FROM json_each(c.fields)
             WHERE json_extract(value, '$.type') = 'date' LIMIT 1)) AS date,
           json_extract(r.data, '$.' || (SELECT json_extract(value, '$.key') FROM json_each(c.fields)
             WHERE json_extract(value, '$.type') IN ('text', 'choice') AND (json_extract(value, '$.key') IN ('tags', 'tag', 'labels')
               OR json_extract(value, '$.label') IN ('Thẻ', 'Nhãn')) LIMIT 1)) AS tags,
           (SELECT COUNT(*) FROM links l WHERE l.source_id = r.id OR l.target_id = r.id) AS degree
         FROM records r JOIN collections c ON c.id = r.collection_id
         WHERE r.deleted = 0 AND c.deleted = 0 AND (? = '' OR r.collection_id = ?)
         ORDER BY r.id IN (SELECT value FROM json_each(?)) DESC, degree DESC, r.updated_at DESC LIMIT ?`
      )
      .all(collectionId ?? '', collectionId ?? '', JSON.stringify(first), max + 1) as {
        id: string; collection_id: string; title: unknown; degree: number; updated_at: number; status: unknown; date: unknown; tags: unknown;
      }[];
    const truncated = rows.length > max;
    const nodes = rows.slice(0, max).map((row) => ({
      id: row.id,
      collectionId: row.collection_id,
      title: String(row.title ?? ''),
      degree: row.degree,
      updatedAt: row.updated_at,
      ...(typeof row.status === 'string' && row.status && { status: row.status }),
      ...(typeof row.date === 'string' && row.date && { date: row.date }),
      ...(typeof row.tags === 'string' && row.tags.trim() && { tags: parseTags(row.tags) }),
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
    if (this.lookup?.ready()) return this.lookup.find(label, collectionId, self);
    const rows = this.db
      .query(
        `SELECT r.id, ${TITLE} AS title FROM records r JOIN collections c ON c.id = r.collection_id
         WHERE r.deleted = 0 AND c.deleted = 0 AND r.id != ? AND CAST(${TITLE} AS TEXT) LIKE ? ESCAPE '\\'
         ORDER BY (r.collection_id = ?) DESC, r.created_at LIMIT ?`
      )
      .all(self, likeText(label), collectionId, beyondEnglish(label) ? -1 : 1) as { id: string; title: unknown }[];
    return rows.find((row) => sameText(String(row.title), label))?.id ?? null;
  }
}

