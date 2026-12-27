import type { Database } from 'bun:sqlite';
import type { LinkedRecord } from '../db/links';
import type { ChangeResult } from '../chat-changes/types';
import type { Store } from '../db/store';
import { type Field, type RecordData, type RecordValue, relationIds } from '../domain/fields';
import { parseWikilinks } from '../domain/wikilinks';
import { LumenError } from '../errors';
import { readShare } from '../mind/read-share';
import { VERSION_COLUMNS, versionValue } from './history';
import type { RecordVersion } from './history-types';
import { movedFields } from './moved-fields';
import type { Author, FieldChange, LinkEntry, RecordSource, RecordTimeline, TimelineEntry, VersionEntry } from './record-timeline-types';

const PAGE = 30;
/** A record and its links are written in one transaction, so their times are this close at most. */
const TOGETHER = 1_000;

type VersionRow = Parameters<typeof versionValue>[0];
type LinkRow = { id: number; source_id: string; target_id: string; field: string; label: string; ts: number; active: number };
type Cursor = { version: number; ts: number; link: number };

const START: Cursor = { version: Number.MAX_SAFE_INTEGER, ts: Number.MAX_SAFE_INTEGER, link: Number.MAX_SAFE_INTEGER };

function readCursor(text: string | null): Cursor {
  if (!text) return START;
  const [version, ts, link] = text.split('.').map(Number);
  if (![version, ts, link].every((n) => Number.isSafeInteger(n) && n! >= 0)) throw new LumenError('invalid_request');
  return { version: version!, ts: ts!, link: link! };
}

/** What the maker of a direct link wrote down. A suggestion's receipt starts with it. */
function signed(ref: string | null): Author | null {
  const by = /^(app|mcp|import|autopilot)(?:-|$)/.exec(ref ?? '')?.[1];
  return by === 'app' ? { who: 'user' } : by === 'mcp' ? { who: 'app' } : by === 'import' ? { who: 'import' } : by === 'autopilot' ? { who: 'lumen' } : null;
}

const plain = (value: RecordValue | undefined): RecordValue => value === undefined || value === '' ? null : value;

/** The fields whose value differs. An empty text and a missing value are the same. */
export function changedFields(before: RecordData, after: RecordData): FieldChange[] {
  return [...new Set([...Object.keys(after), ...Object.keys(before)])]
    .map((key) => ({ key, before: plain(before[key]), after: plain(after[key]) }))
    .filter((change) => change.before !== change.after);
}

/** Everything that happened to one record, newest first: its versions and its links. */
export class RecordTimelines {
  private readonly db: Database;

  constructor(private readonly store: Store) {
    this.db = store.db;
  }

  read(recordId: string, before: string | null = null): RecordTimeline {
    const record = this.store.getRecord(recordId);
    const { fields } = this.store.getCollection(record.collectionId);
    const cursor = readCursor(before);
    const versions = (this.db.query(`
      SELECT ${VERSION_COLUMNS} FROM record_versions WHERE record_id = ? AND id < ? ORDER BY id DESC LIMIT ?
    `).all(recordId, cursor.version, PAGE + 2) as VersionRow[]).map(versionValue);
    const links = this.db.query(`
      SELECT * FROM (SELECT * FROM link_versions WHERE source_id = ? UNION SELECT * FROM link_versions WHERE target_id = ?)
      WHERE ts < ? OR (ts = ? AND id < ?) ORDER BY ts DESC, id DESC LIMIT ?
    `).all(recordId, recordId, cursor.ts, cursor.ts, cursor.link, PAGE + 1) as LinkRow[];

    const now = movedFields(this.db, recordId);
    const entries: TimelineEntry[] = [];
    let [v, l] = [0, 0];
    while (v + l < PAGE && (v < versions.length || l < links.length)) {
      const version = versions[v];
      const link = links[l];
      if (link && (!version || link.ts >= version.ts)) {
        l += 1;
        const entry = this.link(link, recordId);
        if (entry) entries.push(entry);
      } else {
        v += 1;
        entries.push(this.version(version!, versions[v], record, now));
      }
    }
    const more = v < versions.length || l < links.length;
    const latest = this.db.query('SELECT max(id) AS id FROM record_versions WHERE record_id = ?').get(recordId) as { id: number | null };
    const share = readShare(this.store, recordId);
    return {
      entries, latest: latest.id, ...this.names(entries, fields, record.collectionId), sources: this.sources(recordId), ...(share ? { share } : {}),
      next: more ? [v ? versions[v - 1]!.id : cursor.version, l ? links[l - 1]!.ts : cursor.ts, l ? links[l - 1]!.id : cursor.link].join('.') : null,
    };
  }

  /** Every version of a record written between two moments, the newest first, however many came later. */
  written(recordId: string, from: number, until: number) {
    const record = this.store.getRecord(recordId);
    const { fields } = this.store.getCollection(record.collectionId);
    // The version before is the one written before it, whatever its time says: a clock can be set back.
    const before = this.db.query(`SELECT ${VERSION_COLUMNS} FROM record_versions WHERE record_id = ? AND id < ? ORDER BY id DESC LIMIT 1`);
    const now = movedFields(this.db, recordId);
    const entries = (this.db.query(`SELECT ${VERSION_COLUMNS} FROM record_versions WHERE record_id = ? AND ts BETWEEN ? AND ? ORDER BY id DESC`)
      .all(recordId, from, until) as VersionRow[]).map((row) => {
      const previous = before.get(recordId, row.id) as VersionRow | null;
      return this.version(versionValue(row), previous ? versionValue(previous) : undefined, record, now);
    });
    return { entries, oldFields: this.names(entries, fields, record.collectionId).oldFields };
  }

  private version(version: RecordVersion, previous: RecordVersion | undefined, record: { createdAt: number; data: RecordData }, now: ReturnType<typeof movedFields>): VersionEntry {
    const changes = version.deleted || !previous ? [] : changedFields(previous.data, version.data);
    const first = !previous && version.baseVersion == null && !version.deleted && Math.abs(version.ts - record.createdAt) < 5 * TOGETHER;
    const kind = version.kind === 'baseline' ? 'baseline'
      : version.deleted ? 'deleted'
        : version.kind === 'restore' ? 'restored'
          : version.kind === 'lens' ? 'lens'
            : first ? 'created' : previous ? 'changed' : 'earliest';
    const from = kind === 'restored' && version.baseVersion != null
      ? this.db.query('SELECT ts FROM record_versions WHERE id = ? AND record_id = ?').get(version.baseVersion, version.recordId) as { ts: number } | null
      : null;
    const restores = version.deleted ? [] : changedFields(record.data, now(version)).map((change) => change.key);
    return {
      type: 'version', id: version.id, ts: version.ts, kind, author: this.author(version, changes),
      // A restore of a deleted record compares with nothing, so it lists no fields.
      changes: kind === 'created' ? changedFields({}, version.data) : previous?.deleted ? [] : changes,
      restoredFrom: from?.ts ?? null,
      source: version.kind === 'process' && version.rawId ? this.original(version.rawId) : null,
      lens: kind === 'lens' && version.lens ? { id: version.lens.id, name: version.lens.name } : null,
      restores: restores.length ? restores : null,
      ...(version.kind === 'chat' && { chat: this.message(version) }),
    };
  }

  /**
   * The actor column alone is no proof. A write that recorded no context says 'user' by default,
   * and in older data so does a file that was read again and a fact kept from a chat by itself.
   */
  private author(version: RecordVersion, changes: FieldChange[]): Author | null {
    if (version.kind === 'baseline') return null;
    if (version.actor === 'import') return { who: 'import' };
    if (version.actor === 'system') return { who: 'lumen' };
    // Written because the person said so in a chat, or pressed a button there.
    if (version.kind === 'chat') return { who: 'user' };
    // Edits by a person also carry the last model's name, so only a model's own version names one.
    if (version.actor === 'model') return version.model === 'mcp' ? { who: 'app' } : { who: 'model', model: version.model ?? null };
    if (version.fields == null && version.baseVersion == null) return null;
    if (version.kind === 'process') return { who: 'user', draft: version.model ?? null };
    if (version.kind !== 'restore' && changes.some((change) => change.key === 'modified') && this.fromFile(version.recordId)
      && !this.audited('PUT /api/records/:id', version.recordId, `version:${version.id}`)) return null;
    if (version.baseVersion == null && this.keptByItself(version.recordId)) return { who: 'lumen' };
    return { who: 'user' };
  }

  /** The message a version came from, while its chat is still there. */
  private message(version: RecordVersion): VersionEntry['chat'] {
    const rows = this.db.query(`SELECT i.thread_id AS threadId, coalesce(c.receipt_for, c.id) AS turnId, i.result FROM learning_items i JOIN chat_turns c ON c.id = i.turn_id
      WHERE i.kind = 'marker' AND (i.key LIKE 'change:%' OR i.key LIKE 'plan:%') AND instr(i.result, ?)`).all(JSON.stringify(version.recordId)) as { threadId: string; turnId: string; result: string }[];
    const row = rows.find(({ result }) => (JSON.parse(result) as ChangeResult).made.some((op) => op.op !== 'link' && op.version === version.id));
    return row ? { threadId: row.threadId, turnId: row.turnId } : null;
  }

  private fromFile(recordId: string) {
    return Boolean(this.db.query('SELECT 1 FROM mind_files WHERE record_id = ? LIMIT 1').get(recordId));
  }

  private keptByItself(recordId: string) {
    return Boolean(this.db.query("SELECT 1 FROM learning_items WHERE status = 'auto' AND instr(result, ?) LIMIT 1").get(JSON.stringify(recordId)));
  }

  private audited(action: string, entity: string, after: string) {
    return Boolean(this.db.query(`
      SELECT 1 FROM audit_events WHERE action = ? AND entity = ? AND after_ref = ? AND outcome = 'accepted' AND actor = 'user' LIMIT 1
    `).get(action, entity, after));
  }

  private link(row: LinkRow, recordId: string): LinkEntry | null {
    const incoming = row.source_id !== recordId;
    const other = this.describe(incoming ? row.source_id : row.target_id);
    if (!other) return null;
    const direct = row.field.startsWith('~');
    const found = direct ? this.directCause(row) : this.writtenCause(row, !incoming);
    // The record's own version already shows a relation field before and after.
    if (found === 'shown') return null;
    return {
      type: 'link', id: row.id, ts: row.ts, added: row.active === 1, incoming, other,
      field: direct ? '' : row.field, label: direct ? row.label : '', baseline: !direct && row.active === 1 && this.fromStart(row),
      author: null, via: null, reason: null, ...found,
    };
  }

  /** A direct link says where it came from. Who removed, renamed or brought it back is only in the activity log. */
  private directCause(row: LinkRow): Partial<LinkEntry> {
    const matches = this.db.query(`
      SELECT id, origin, origin_ref, created_at, updated_at FROM record_relationships WHERE source_id = ? AND target_id = ?
    `).all(row.source_id, row.target_id) as { id: string; origin: string; origin_ref: string | null; created_at: number; updated_at: number }[];
    const made = row.active ? matches.find((item) => item.created_at === row.ts) : undefined;
    if (made) {
      const via = made.origin === 'suggestion' ? 'suggestion' : made.origin === 'learning' ? 'chat' : null;
      const planned = made.origin_ref && this.db.query('SELECT 1 FROM chat_plans WHERE id = ?').get(made.origin_ref);
      // A plan is written only after the person's yes.
      const author = planned ? { who: 'user' as const } : via === 'chat' ? this.learnedBy(made.origin_ref) : signed(made.origin_ref);
      const idea = via === 'suggestion' && !planned ? this.db.query(`
        SELECT reason FROM mind_ideas WHERE state = 'accepted'
          AND ((source_id = ? AND target_id = ?) OR (source_id = ? AND target_id = ?)) LIMIT 1
      `).get(row.source_id, row.target_id, row.target_id, row.source_id) as { reason: string } | null : null;
      return { via: planned ? 'chat' : via, author, reason: idea?.reason || null };
    }
    for (const { id, updated_at } of matches) {
      const event = this.db.query(`
        SELECT actor FROM audit_events WHERE ts >= ?1 AND ts <= ?2 AND outcome = 'accepted' AND (
          (actor = 'user' AND ((entity = ?3 AND action IN ('PATCH /api/relationships/:id', 'DELETE /api/relationships/:id', 'POST /api/relationships/:id/restore'))
            OR (after_ref = ?3 AND action = 'POST /api/relationships')))
          OR (actor = 'model' AND entity = ?3 AND action GLOB 'mcp.lumen_relationship_*')) ORDER BY id LIMIT 1
      `).get(row.ts, row.ts + TOGETHER, id) as { actor: string } | null;
      if (event) return { author: event.actor === 'user' ? { who: 'user' } : { who: 'app' } };
      const learned = row.active && updated_at === row.ts ? this.db.query(`
        SELECT i.id FROM learning_items i, json_each(i.result, '$.relationshipRevisions') r
        WHERE json_extract(r.value, '$.id') = ? AND json_extract(r.value, '$.updatedAt') = ? LIMIT 1
      `).get(id, row.ts) as { id: string } | null : null;
      if (learned) return { via: 'chat', author: this.learnedBy(learned.id) };
    }
    return {};
  }

  /** Whether the person accepted what a chat taught, or Lumen kept it by itself. An item undone before that was stored does not say. */
  private learnedBy(id: string | null): Author | null {
    const item = id && this.db.query("SELECT status, kind, json_extract(result, '$.auto') AS auto FROM learning_items WHERE id = ?").get(id) as { status: string; kind: string; auto: number | null } | null;
    if (!item) return null;
    // A change from a chat is made only by a press on its card, also when it was undone later.
    if (item.kind === 'marker') return { who: 'user' };
    if (item.status === 'auto' || item.auto === 1) return { who: 'lumen' };
    return item.status === 'accepted' || item.auto === 0 ? { who: 'user' } : null;
  }

  /** Finds the version that wrote or erased this link, by looking for it in the version's text. */
  private writtenCause(row: LinkRow, own: boolean): Partial<LinkEntry> | 'shown' {
    const near = (this.db.query(`
      SELECT ${VERSION_COLUMNS} FROM record_versions WHERE record_id = ? AND ts BETWEEN ? AND ? ORDER BY abs(ts - ?), id DESC LIMIT 5
    `).all(row.source_id, row.ts - TOGETHER, row.ts + TOGETHER, row.ts) as VersionRow[]).map(versionValue);
    const holds = (data: RecordData) => relationIds(data[row.field]).includes(row.target_id)
      || (typeof data[row.field] === 'string' && parseWikilinks(String(data[row.field])).some((label) => label.toLowerCase() === row.label.toLowerCase()));
    for (const version of near) {
      const older = this.db.query(`SELECT ${VERSION_COLUMNS} FROM record_versions WHERE record_id = ? AND id < ? ORDER BY id DESC LIMIT 1`)
        .get(row.source_id, version.id) as VersionRow | null;
      if (!older && (version.baseVersion != null || version.kind === 'baseline')) continue;
      const previous = older ? versionValue(older) : null;
      if (holds(version.data) !== Boolean(row.active) || (previous ? holds(previous.data) : false) === Boolean(row.active)) continue;
      if (own && relationIds(row.active ? version.data[row.field] : previous?.data[row.field]).includes(row.target_id)) return 'shown';
      return { author: this.author(version, previous ? changedFields(previous.data, version.data) : []) };
    }
    return row.active ? this.waited(row) : {};
  }

  /** A [[title]] that waited is linked by whoever wrote or renamed the record with that title. */
  private waited(row: LinkRow): Partial<LinkEntry> {
    const near = (this.db.query(`
      SELECT ${VERSION_COLUMNS} FROM record_versions WHERE record_id = ? AND ts BETWEEN ? AND ? AND deleted = 0 ORDER BY abs(ts - ?), id DESC LIMIT 5
    `).all(row.target_id, row.ts - TOGETHER, row.ts + TOGETHER, row.ts) as VersionRow[]).map(versionValue);
    const title = (version: RecordVersion) => {
      const found = this.db.query("SELECT json_extract(fields, '$[0].key') AS key FROM collections WHERE id = ?").get(version.collectionId) as { key: string } | null;
      return String(found ? version.data[found.key] ?? '' : '').toLowerCase();
    };
    for (const version of near) {
      const older = this.db.query(`SELECT ${VERSION_COLUMNS} FROM record_versions WHERE record_id = ? AND id < ? ORDER BY id DESC LIMIT 1`)
        .get(row.target_id, version.id) as VersionRow | null;
      const previous = older ? versionValue(older) : null;
      if (version.kind === 'baseline' || title(version) !== row.label.toLowerCase() || (previous && !previous.deleted && title(previous) === title(version))) continue;
      return { author: this.author(version, previous ? changedFields(previous.data, version.data) : []) };
    }
    return {};
  }

  /** Links found when history began were copied right after the records' first versions. */
  private fromStart(row: LinkRow) {
    const first = this.db.query("SELECT ts FROM record_versions WHERE record_id = ? AND kind = 'baseline' ORDER BY id LIMIT 1")
      .get(row.source_id) as { ts: number } | null;
    return Boolean(first && row.ts >= first.ts && row.ts - first.ts < 5 * TOGETHER);
  }

  private describe(id: string): (LinkedRecord & { deleted: boolean }) | null {
    const live = this.store.links.describe(id);
    if (live) return { ...live, deleted: false };
    const row = this.db.query(`
      SELECT v.collection_id, json_extract(v.data, '$.' || json_extract(c.fields, '$[0].key')) AS title
      FROM record_versions v JOIN collections c ON c.id = v.collection_id
      WHERE v.record_id = ? AND v.deleted = 0 ORDER BY v.id DESC LIMIT 1
    `).get(id) as { collection_id: string; title: unknown } | null;
    return row && { id, collectionId: row.collection_id, title: String(row.title ?? ''), deleted: true };
  }

  private original(id: string) {
    return this.db.query('SELECT id, title FROM raw_inputs WHERE id = ?').get(id) as { id: string; title: string } | null;
  }

  private names(entries: TimelineEntry[], fields: Field[], collectionId: string) {
    const changes = entries.flatMap((entry) => entry.type === 'version' ? entry.changes : []);
    const missing = new Set([...changes.map((change) => change.key), ...entries.flatMap((entry) => entry.type === 'version' ? entry.restores ?? [] : [])]);
    for (const field of fields) missing.delete(field.key);
    const oldFields: Field[] = [];
    if (missing.size) {
      const rows = this.db.query('SELECT fields FROM collection_versions WHERE collection_id = ? ORDER BY id DESC').iterate(collectionId) as Iterable<{ fields: string }>;
      for (const row of rows) {
        for (const field of JSON.parse(row.fields) as Field[]) if (missing.delete(field.key)) oldFields.push(field);
        if (!missing.size) break;
      }
    }
    const names: RecordTimeline['names'] = {};
    const relations = new Set([...fields, ...oldFields].filter((field) => field.type === 'relation').map((field) => field.key));
    for (const change of changes) {
      if (!relations.has(change.key)) continue;
      for (const id of [...relationIds(change.before), ...relationIds(change.after)]) {
        const found = names[id] ? null : this.describe(id);
        if (found) names[id] = found;
      }
    }
    return { names, oldFields };
  }

  private sources(recordId: string): RecordSource[] {
    const originals = this.db.query(`
      SELECT v.raw_id AS id, r.title, r.kind, r.origin, r.ts FROM (
        SELECT raw_id, max(id) AS last FROM record_versions WHERE record_id = ? AND raw_id IS NOT NULL GROUP BY raw_id
      ) v LEFT JOIN raw_inputs r ON r.id = v.raw_id ORDER BY v.last DESC LIMIT 50
    `).all(recordId) as { id: string; title: string | null; kind: Extract<RecordSource, { type: 'original' }>['kind']; origin: string; ts: number }[];
    const files = this.db.query(`
      SELECT source_id || ':' || path AS id, path AS title, updated_at AS ts, state = 'missing' AS missing FROM mind_files WHERE record_id = ? ORDER BY updated_at DESC LIMIT 20
    `).all(recordId) as { id: string; title: string; ts: number; missing: number }[];
    return [
      ...originals.map((row): RecordSource => row.title === null ? { type: 'gone', id: row.id } : { ...row, type: 'original', title: row.title }),
      ...files.map((row): RecordSource => ({ ...row, type: 'file', title: row.title.split(/[\\/]/).at(-1) || row.title, missing: Boolean(row.missing) })),
    ];
  }
}
