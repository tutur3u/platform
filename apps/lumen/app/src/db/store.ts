import { desktopRecord } from '../domain/desktop-records';
import type { Database } from 'bun:sqlite';
import { randomUUID } from 'node:crypto';
import { withRecordScore } from '../data/record-scoring';
import type { VersionContext } from '../data/history-types';
import { type Field, fieldsSchema, LIMITS, type RecordData } from '../domain/fields';
import { type CollectionKind, DEFAULT_COLLECTIONS, isDefaultCollection } from '../domain/templates';
import { LumenError } from '../errors';
import { redactStoredText } from '../secrets/redact';
import { LinkIndex } from './links';

export interface Collection {
  id: string;
  kind: CollectionKind;
  name: string;
  /** A Lucide icon name; absent or null shows the icon of the kind. */
  icon?: string | null;
  fields: Field[];
  createdAt: number;
  updatedAt: number;
  count: number;
}

export interface StoredRecord {
  id: string;
  collectionId: string;
  data: RecordData;
  /** Sample origin is independent of the editable fields and the latest author. */
  synthetic?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface GenerationLog {
  collectionId: string;
  provider: string;
  model: string;
  requested: number;
  created: number;
  error: string | null;
}

interface CollectionRow {
  id: string;
  kind: CollectionKind;
  name: string;
  icon: string | null;
  fields: string;
  created_at: number;
  updated_at: number;
  count: number;
}

interface RecordRow {
  id: string;
  collection_id: string;
  data: string;
  synthetic: number;
  deleted: number;
  created_at: number;
  updated_at: number;
}

const toCollection = (row: CollectionRow): Collection => ({
  id: row.id,
  kind: row.kind,
  name: row.name,
  icon: row.icon,
  fields: JSON.parse(row.fields) as Field[],
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  count: row.count,
});

const toRecord = (row: RecordRow): StoredRecord => ({
  id: row.id,
  collectionId: row.collection_id,
  data: JSON.parse(row.data) as RecordData,
  synthetic: row.synthetic === 1,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const COLLECTION_SELECT = `
  SELECT c.id, c.kind, c.name, c.icon, c.fields, c.created_at, c.updated_at,
    (SELECT COUNT(*) FROM records r WHERE r.collection_id = c.id AND r.deleted = 0) AS count
  FROM collections c`;

function cleanName(name: unknown) {
  const text = typeof name === 'string' ? name.trim() : '';
  if (!text || text.length > 120) {
    throw new LumenError('invalid_name', 400, 'A name of 1 to 120 characters is required');
  }
  return text;
}

/** An icon is a Lucide component name; the interface falls back for names it does not ship. */
function cleanIcon(icon: unknown): string | null {
  if (icon === null || icon === '') return null;
  if (typeof icon === 'string' && /^[A-Z][A-Za-z0-9]{0,63}$/.test(icon)) return icon;
  throw new LumenError('invalid_icon', 400, 'An icon name of 1 to 64 letters or digits is required');
}

export function readSetting(db: Database, key: string): string | null {
  const row = db.query('SELECT value FROM meta WHERE key = ?').get(`setting.${key}`) as { value: string } | null;
  return row?.value ?? null;
}

export class Store {
  readonly deviceId: string;
  readonly links: LinkIndex;

  constructor(
    readonly db: Database,
    private readonly now: () => number = Date.now
  ) {
    this.deviceId = this.ensureDeviceId();
    this.db.transaction(() => this.seedDefaults())();
    this.links = new LinkIndex(db, now);
    this.indexLinksOnce();
  }

  /** Builds the link index for records written before it existed. */
  private indexLinksOnce() {
    if (this.db.query("SELECT 1 FROM meta WHERE key = 'links_indexed'").get()) return;
    this.db.transaction(() => {
      for (const collection of this.listCollections()) this.reindex(collection.id);
      this.db.query("INSERT INTO meta (key, value) VALUES ('links_indexed', '1')").run();
    })();
  }

  private reindex(collectionId: string) {
    const { fields } = this.getCollection(collectionId);
    const rows = this.db
      .query('SELECT * FROM records WHERE collection_id = ? AND deleted = 0')
      .all(collectionId) as RecordRow[];
    for (const row of rows) this.links.index(toRecord(row), fields);
  }

  private ensureDeviceId() {
    this.db
      .query("INSERT OR IGNORE INTO meta (key, value) VALUES ('device_id', ?)")
      .run(randomUUID());
    return (this.db.query("SELECT value FROM meta WHERE key = 'device_id'").get() as {
      value: string;
    }).value;
  }

  /** Timestamps of 0 make an untouched default lose to any real edit when syncing. */
  private seedDefaults() {
    const insert = this.db.query(
      `INSERT OR IGNORE INTO collections (id, kind, name, fields, created_at, updated_at, updated_by)
       VALUES (?, ?, ?, ?, 0, 0, ?)`
    );
    for (const item of DEFAULT_COLLECTIONS) {
      insert.run(item.id, item.kind, item.name, JSON.stringify(item.fields), this.deviceId);
      if (item.id === 'default-tasks') {
        // Add the new field once without rewriting record history, timestamps or legacy values.
        const row = this.db.query("SELECT fields FROM collections WHERE id = ? AND kind = 'tasks' AND deleted = 0")
          .get(item.id) as { fields: string } | null;
        if (!row) continue;
        const fields = fieldsSchema.parse(JSON.parse(row.fields));
        if (!fields.some(field => field.key === 'status')) {
          const next = fieldsSchema.parse([...fields, item.fields.find(field => field.key === 'status')]);
          this.db.query('UPDATE collections SET fields = ? WHERE id = ?').run(JSON.stringify(next), item.id);
        }
      }
    }
  }

  /** A small setting kept in the database, such as a local provider's address. */
  getSetting(key: string) {
    return readSetting(this.db, key);
  }

  setSetting(key: string, value: string | null) {
    if (value === null) this.db.query('DELETE FROM meta WHERE key = ?').run(`setting.${key}`);
    else this.db.query('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(`setting.${key}`, value);
  }

  listCollections(): Collection[] {
    const rows = this.db
      .query(`${COLLECTION_SELECT} WHERE c.deleted = 0 ORDER BY c.created_at, c.rowid`)
      .all() as CollectionRow[];
    return rows.map(toCollection);
  }

  getCollection(id: string): Collection {
    const row = this.db
      .query(`${COLLECTION_SELECT} WHERE c.id = ? AND c.deleted = 0`)
      .get(id) as CollectionRow | null;
    if (!row) throw new LumenError('not_found', 404);
    return toCollection(row);
  }

  createCollection(input: { name: unknown; fields: unknown; id?: string; icon?: unknown }): Collection {
    const name = cleanName(input.name);
    const icon = input.icon === undefined ? null : cleanIcon(input.icon);
    const fields = fieldsSchema.safeParse(input.fields);
    if (!fields.success) {
      throw new LumenError('invalid_fields', 400, fields.error.issues[0]?.message);
    }
    if (this.listCollections().length >= LIMITS.collections) {
      throw new LumenError('limit_reached', 400, 'Too many collections');
    }
    const id = input.id ?? randomUUID();
    const time = this.now();
    this.db
      .query(
        `INSERT INTO collections (id, kind, name, icon, fields, created_at, updated_at, updated_by)
         VALUES (?, 'dataset', ?, ?, ?, ?, ?, ?)`
      )
      .run(id, name, icon, JSON.stringify(fields.data), time, time, this.deviceId);
    return this.getCollection(id);
  }

  renameCollection(id: string, name: unknown): Collection {
    const current = this.getCollection(id);
    this.db
      .query('UPDATE collections SET name = ?, updated_at = ?, updated_by = ? WHERE id = ?')
      .run(cleanName(name), this.after(current.updatedAt), this.deviceId, id);
    return this.getCollection(id);
  }

  /** Any collection, built-in ones included, may choose its icon; null restores the default. */
  setCollectionIcon(id: string, icon: unknown): Collection {
    const current = this.getCollection(id);
    this.db
      .query('UPDATE collections SET icon = ?, updated_at = ?, updated_by = ? WHERE id = ?')
      .run(cleanIcon(icon), this.after(current.updatedAt), this.deviceId, id);
    return this.getCollection(id);
  }

  /**
   * Replaces a dataset's fields. Values of a removed field stay in each record across saves;
   * a kept field keeps its key, so its values stay attached.
   */
  updateFields(id: string, input: unknown): Collection {
    const current = this.getCollection(id);
    if (current.kind !== 'dataset' || isDefaultCollection(id)) {
      throw new LumenError('cannot_edit_default', 400, 'Built-in collections keep their fields');
    }
    const fields = fieldsSchema.safeParse(input);
    if (!fields.success) {
      throw new LumenError('invalid_fields', 400, fields.error.issues[0]?.message);
    }
    this.db
      .query('UPDATE collections SET fields = ?, updated_at = ?, updated_by = ? WHERE id = ?')
      .run(JSON.stringify(fields.data), this.after(current.updatedAt), this.deviceId, id);
    this.reindex(id);
    return this.getCollection(id);
  }

  /** Deletion leaves an empty tombstone so that it can be synced. */
  deleteCollection(id: string) {
    const current = this.getCollection(id);
    if (current.kind !== 'dataset' || isDefaultCollection(id)) {
      throw new LumenError('cannot_delete_default', 400, 'Built-in collections cannot be deleted');
    }
    const time = this.after(current.updatedAt);
    this.db.transaction(() => {
      const ids = this.db.query('SELECT id FROM records WHERE collection_id = ? AND deleted = 0').all(id) as { id: string }[];
      for (const row of ids) this.links.remove(row.id);
      this.db
        .query(
          `UPDATE records SET deleted = 1, data = '{}', updated_at = MAX(updated_at + 1, ?), updated_by = ?
           WHERE collection_id = ? AND deleted = 0`
        )
        .run(time, this.deviceId, id);
      this.db
        .query('UPDATE collections SET deleted = 1, updated_at = ?, updated_by = ? WHERE id = ?')
        .run(time, this.deviceId, id);
    })();
  }

  listRecords(
    collectionId: string,
    options: { search?: string; limit?: number; offset?: number } = {}
  ): { records: StoredRecord[]; total: number } {
    this.getCollection(collectionId);
    const limit = Math.min(Math.max(options.limit ?? 100, 1), LIMITS.records);
    const offset = Math.max(options.offset ?? 0, 0);
    const search = options.search?.trim();
    // Match values only, so a search for a field name does not match every row.
    const filter = search
      ? `AND EXISTS (SELECT 1 FROM json_each(records.data) j
           WHERE CAST(j.value AS TEXT) LIKE ? ESCAPE '\\')`
      : '';
    const params: string[] = [collectionId];
    if (search) params.push(`%${search.replace(/[\\%_]/g, '\\$&')}%`);
    const where = `FROM records WHERE collection_id = ? AND deleted = 0 ${filter}`;
    const total = (this.db.query(`SELECT COUNT(*) AS n ${where}`).get(...params) as { n: number }).n;
    const rows = this.db
      .query(`SELECT * ${where} ORDER BY created_at DESC, rowid DESC LIMIT ? OFFSET ?`)
      .all(...params, limit, offset) as RecordRow[];
    return { records: rows.map(toRecord), total };
  }

  getRecord(id: string): StoredRecord {
    const row = this.db
      .query('SELECT * FROM records WHERE id = ? AND deleted = 0')
      .get(id) as RecordRow | null;
    if (!row) throw new LumenError('not_found', 404);
    return toRecord(row);
  }

  createRecords(
    collectionId: string, items: unknown[], actor: VersionContext['actor'] = 'user',
    model?: string, options: { synthetic?: boolean } = {}
  ): StoredRecord[] {
    const collection = this.getCollection(collectionId);
    const parsed = items.map((item) => desktopRecord(collectionId, collection.fields, item));
    for (const data of parsed) this.links.checkRelations(collection.fields, data);
    const synthetic = options.synthetic ? parsed.map(() => true) : undefined;
    const ids = this.insertRecords(collectionId, parsed, actor, { model, synthetic });
    return ids.map((id) => this.getRecord(id));
  }

  /** Snapshots can include values from fields that have since been edited or removed. */
  importRecords(collectionId: string, records: RecordData[], ids?: string[], synthetic?: boolean[]) {
    if (records.length) this.insertRecords(collectionId, records, 'import', { ids, synthetic });
  }

  private insertRecords(
    collectionId: string, parsed: RecordData[], actor: VersionContext['actor'],
    options: { ids?: string[]; model?: string; synthetic?: boolean[] }
  ) {
    const { fields } = this.getCollection(collectionId);
    const total = (
      this.db.query('SELECT COUNT(*) AS n FROM records WHERE deleted = 0').get() as { n: number }
    ).n;
    if (total + parsed.length > LIMITS.records) {
      throw new LumenError('limit_reached', 400, `Lumen holds up to ${LIMITS.records} records`);
    }
    const insert = this.db.query(
      `INSERT INTO records (id, collection_id, data, created_at, updated_at, updated_by, synthetic)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    );
    return this.db.transaction(() =>
      parsed.map((data, index) => {
        const id = options.ids?.[index] ?? randomUUID();
        const time = this.now();
        withRecordScore(this, { id, collectionId, fields, data, actor, model: options.model }, () => {
          insert.run(id, collectionId, JSON.stringify(data), time, time, this.deviceId, options.synthetic?.[index] ? 1 : 0);
          this.links.index({ id, collectionId, data }, fields);
        });
        return id;
      })
    )();
  }

  updateRecord(id: string, input: unknown, model?: string): StoredRecord {
    const current = this.getRecord(id);
    const { fields } = this.getCollection(current.collectionId);
    const data = desktopRecord(current.collectionId, fields, input, current.data);
    this.links.checkRelations(fields, data);
    withRecordScore(this, { id, collectionId: current.collectionId, fields, data, before: current.data, actor: model ? 'model' : 'user', model }, this.db.transaction(() => {
      this.db
        .query('UPDATE records SET data = ?, updated_at = ?, updated_by = ? WHERE id = ?')
        .run(JSON.stringify(data), this.after(current.updatedAt), this.deviceId, id);
      this.links.index({ id, collectionId: current.collectionId, data }, fields);
    }));
    return this.getRecord(id);
  }

  /** Restores historical data on the current collection schema, retaining obsolete field values. */
  restoreRecord(id: string, data: RecordData, reconnect = true): StoredRecord {
    const current = this.db.query('SELECT * FROM records WHERE id = ?').get(id) as RecordRow | null;
    if (!current) throw new LumenError('not_found', 404);
    const collection = this.getCollection(current.collection_id);
    this.db.transaction(() => {
      this.db.query('UPDATE records SET data = ?, deleted = 0, updated_at = ?, updated_by = ? WHERE id = ?')
        .run(JSON.stringify(data), this.after(current.updated_at), this.deviceId, id);
      this.links.index({ id, collectionId: collection.id, data }, collection.fields);
      if (reconnect && current.deleted) this.links.reconnect([id]);
    })();
    return this.getRecord(id);
  }

  deleteRecord(id: string) {
    const current = this.getRecord(id);
    this.db.transaction(() => {
      this.links.remove(id);
      this.db
        .query("UPDATE records SET deleted = 1, data = '{}', updated_at = ?, updated_by = ? WHERE id = ?")
        .run(this.after(current.updatedAt), this.deviceId, id);
    })();
  }

  /** Deletes several records in one transaction. Ids that do not exist are skipped. */
  deleteRecords(ids: unknown): number {
    if (!Array.isArray(ids) || ids.length > LIMITS.bulk || ids.some((id) => typeof id !== 'string')) {
      throw new LumenError('invalid_request');
    }
    let deleted = 0;
    this.db.transaction(() => {
      for (const id of ids as string[]) {
        const row = this.db.query('SELECT updated_at FROM records WHERE id = ? AND deleted = 0').get(id) as
          | { updated_at: number }
          | null;
        if (!row) continue;
        this.links.remove(id);
        this.db
          .query("UPDATE records SET deleted = 1, data = '{}', updated_at = ?, updated_by = ? WHERE id = ?")
          .run(this.after(row.updated_at), this.deviceId, id);
        deleted += 1;
      }
    })();
    return deleted;
  }

  logGeneration(entry: GenerationLog) {
    try {
      this.db
        .query(
          `INSERT INTO generations
             (id, collection_id, provider, model, prompt, requested, created, error, created_at)
           VALUES (?, ?, ?, ?, '', ?, ?, ?, ?)`
        )
        .run(
          randomUUID(),
          entry.collectionId,
          redactStoredText(entry.provider),
          redactStoredText(entry.model),
          entry.requested,
          entry.created,
          entry.error === null ? null : redactStoredText(entry.error),
          this.now()
        );
    } catch {
      // A history write must not change the outcome of a generation.
    }
  }

  /** An edit is always newer than the version it replaces, even if the clock moved back. */
  private after(previous: number) {
    return Math.max(this.now(), previous + 1);
  }
}
