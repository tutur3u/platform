import type { SharedSettings } from '../shared/settings';
import { desktopRecord } from '../domain/desktop-records';
import type { Erased } from '../data/erase-types';
import type { Database } from 'bun:sqlite';
import { randomUUID } from 'node:crypto';
import { followFields, followSchema } from '../facts/follow';
import { withRecordScore } from '../data/record-scoring';
import type { VersionContext } from '../data/history-types';
import { BIRTHDAY, birthdayField } from '../domain/birthday';
import { REPEAT, REPEATS } from '../domain/repeat';
import { type Field, fieldsSchema, LIMITS, type RecordData, sameValue } from '../domain/fields';
import { type CollectionKind, DEFAULT_COLLECTIONS, isBuiltIn, isDefaultCollection } from '../domain/templates';
import { LumenError } from '../errors';
import { checkHidden, checkReturn } from '../secrets/hidden';
import { redactStoredText } from '../secrets/redact';
import { LinkIndex } from './links';
import { checkChoices } from './organization-fields';
import { settleParent } from './parents';
import { asTyped, recordsWith } from './word-filter';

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
export function cleanIcon(icon: unknown): string | null {
  if (icon === null || icon === '') return null;
  if (typeof icon === 'string' && /^[A-Z][A-Za-z0-9]{0,63}$/.test(icon)) return icon;
  throw new LumenError('invalid_icon', 400, 'An icon name of 1 to 64 letters or digits is required');
}

export function readSetting(db: Database, key: string): string | null {
  const row = db.query('SELECT value FROM meta WHERE key = ?').get(`setting.${key}`) as { value: string } | null;
  return row?.value ?? null;
}

const ERASURES = 'erase.last';

export class Store {
  readonly deviceId: string;
  readonly links: LinkIndex;
  /** The records and chats deleted for good since Lumen started. Only ids, never text. */
  private readonly gone: Omit<Erased, 'stamp'> = { records: [], chats: [] };
  /** This start of Lumen. A chat without a message lives no longer than that, so a page can tell it ended from one that was deleted. */
  readonly run = randomUUID();

  constructor(
    readonly db: Database,
    private readonly now: () => number = Date.now,
    /** The settings that are the same in every project. Without it all of them are this database's own. */
    readonly shared?: SharedSettings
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
    this.addBirthdayOnce();
    this.addRepeatOnce();
  }

  /** Contacts made before the field existed get it last, once, unless they have one of their own. */
  private addBirthdayOnce() {
    if (this.db.query("SELECT 1 FROM meta WHERE key = 'birthday_added'").get()) return;
    const row = this.db.query("SELECT fields FROM collections WHERE id = 'default-contacts' AND deleted = 0").get() as { fields: string } | null;
    if (!row) return;
    const fields = fieldsSchema.parse(JSON.parse(row.fields));
    if (!birthdayField(fields)) {
      const next = fieldsSchema.safeParse([...fields, BIRTHDAY]);
      if (!next.success) return;
      this.db.query("UPDATE collections SET fields = ? WHERE id = 'default-contacts'").run(JSON.stringify(next.data));
    }
    this.db.query("INSERT INTO meta (key, value) VALUES ('birthday_added', '1')").run();
  }

  /** Tasks and events made before repeats existed get the field last, once each. A field of the person's own with that key stays theirs. */
  private addRepeatOnce() {
    for (const id of Object.keys(REPEATS)) {
      const marker = `repeat_added.${id}`;
      if (this.db.query('SELECT 1 FROM meta WHERE key = ?').get(marker)) continue;
      const row = this.db.query('SELECT fields FROM collections WHERE id = ? AND deleted = 0').get(id) as { fields: string } | null;
      if (!row) continue;
      const fields = fieldsSchema.parse(JSON.parse(row.fields));
      if (!fields.some((field) => field.key === REPEAT.key)) {
        const next = fieldsSchema.safeParse([...fields, REPEAT]);
        if (!next.success) continue;
        this.db.query('UPDATE collections SET fields = ? WHERE id = ?').run(JSON.stringify(next.data), id);
      }
      this.db.query("INSERT INTO meta (key, value) VALUES (?, '1')").run(marker);
    }
  }

  /**
   * Changes whenever a record is deleted for good, so work that read it before neither sends nor saves it. Kept in the
   * database, as another process, such as the MCP server, may be the one that deletes.
   */
  get erasures(): string { return this.getSetting(ERASURES) ?? ''; }

  /** Call it in the transaction that deletes. */
  markErasure() { this.setSetting(ERASURES, randomUUID()); }

  /** For windows that still hold words about it. */
  get erased(): Erased { return { stamp: this.erasures, ...this.gone }; }

  /** Call it once the transaction is through. */
  tellErased({ records, chats }: Omit<Erased, 'stamp'>) {
    this.gone.records = [...this.gone.records, ...records];
    this.gone.chats = [...this.gone.chats, ...chats];
  }

  /**
   * For words that may repeat a record and are to be stored: the window says which deletion it heard of last, and only
   * then did it take out what they repeated. Call it right before storing, with nothing awaited in between.
   */
  heardOf(erasure: string) {
    if (erasure !== this.erasures) throw new LumenError('quote_erased', 409);
  }

  /** A small setting, such as a local provider's address: this project's own, or the default for every project. */
  getSetting(key: string) {
    return this.shared ? this.shared.get(key) : readSetting(this.db, key);
  }

  /** Where the value that counts is kept, so what is counted about a setting is counted for all who use it. */
  holderOf(key: string): Database { return this.shared?.holder(key) ?? this.db; }

  /** Whether nothing of this project may go to another computer. */
  get staysHere() { return this.shared?.staysHere ?? false; }
  get defaultsSettled() { return this.shared?.settled() ?? true; }

  /** Settings that belong together. The default ones are in the first project's database. */
  settingsTogether<T>(run: () => T): T { return this.shared ? this.shared.together(run) : this.db.transaction(run)(); }

  setSetting(key: string, value: string | null) {
    if (this.shared) this.shared.set(key, value);
    else if (value === null) this.db.query('DELETE FROM meta WHERE key = ?').run(`setting.${key}`);
    else this.db.query('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(`setting.${key}`, value);
  }

  listCollections(): Collection[] {
    const rows = this.db
      .query(`${COLLECTION_SELECT} WHERE c.deleted = 0 ORDER BY c.created_at, c.rowid`)
      .all() as CollectionRow[];
    return rows.map(toCollection);
  }

  /** When each dataset, or a record in it, was last added, changed or deleted. Built-in ones nobody touched are left out. */
  collectionChanges(): Record<string, number> {
    const rows = this.db.query(`SELECT c.id, max(c.updated_at, coalesce((SELECT max(r.updated_at) FROM records r WHERE r.collection_id = c.id), 0)) AS at
      FROM collections c WHERE c.deleted = 0`).all() as { id: string; at: number }[];
    return Object.fromEntries(rows.filter((row) => row.at > 0).map((row) => [row.id, row.at]));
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
    if (isBuiltIn(current)) {
      throw new LumenError('cannot_edit_default', 400, 'Built-in collections keep their fields');
    }
    const fields = fieldsSchema.safeParse(input);
    if (!fields.success) {
      throw new LumenError('invalid_fields', 400, fields.error.issues[0]?.message);
    }
    checkChoices(this, id, current.fields, fields.data);
    this.db.transaction(() => {
      this.db
        .query('UPDATE collections SET fields = ?, updated_at = ?, updated_by = ? WHERE id = ?')
        .run(JSON.stringify(fields.data), this.after(current.updatedAt), this.deviceId, id);
      followSchema(this.db, id, fields.data, this.now());
    })();
    this.reindex(id);
    return this.getCollection(id);
  }

  /** Gives a built-in collection the fields and choices an import brings. Those it has stay as they are. */
  widenBuiltIn(id: string, input: Field[]) {
    const current = this.getCollection(id);
    const fields = fieldsSchema.parse(input);
    const kept = current.fields.every((field, index) => fields[index]?.key === field.key && fields[index]!.type === field.type
      && (field.options ?? []).every((option) => fields[index]!.options?.includes(option)));
    if (!isDefaultCollection(id) || !kept) throw new LumenError('invalid_fields');
    if (JSON.stringify(fields) === JSON.stringify(current.fields)) return;
    this.db.query('UPDATE collections SET fields = ?, updated_at = ?, updated_by = ? WHERE id = ?')
      .run(JSON.stringify(fields), this.after(current.updatedAt), this.deviceId, id);
    this.reindex(id);
  }

  /** Takes a field or choices out of a built-in collection again that a person added. What Lumen brings itself always stays. */
  narrowBuiltIn(id: string, input: Field[]) {
    const current = this.getCollection(id);
    const fields = fieldsSchema.parse(input);
    const own = DEFAULT_COLLECTIONS.find((item) => item.id === id)?.fields;
    const fewer = fields.every((field) => { const now = current.fields.find(({ key }) => key === field.key); return now?.type === field.type && (field.options ?? []).every((option) => now.options?.includes(option)); });
    const kept = own?.every((field) => { const next = fields.find(({ key }) => key === field.key); return next?.type === field.type && (field.options ?? []).every((option) => next.options?.includes(option)); });
    if (!fewer || !kept) throw new LumenError('invalid_fields');
    this.db.transaction(() => {
      this.db.query('UPDATE collections SET fields = ?, updated_at = ?, updated_by = ? WHERE id = ?').run(JSON.stringify(fields), this.after(current.updatedAt), this.deviceId, id);
      followSchema(this.db, id, fields, this.now());
    })();
    this.reindex(id);
  }

  /** Deletion leaves an empty tombstone so that it can be synced. */
  deleteCollection(id: string) {
    const current = this.getCollection(id);
    if (isBuiltIn(current)) {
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

  /** Brings a deleted dataset back, still without its records, which their history restores. */
  returnCollection(id: string): Collection {
    const row = this.db.query('SELECT updated_at FROM collections WHERE id = ? AND deleted = 1').get(id) as { updated_at: number } | null;
    if (!row) throw new LumenError('not_found', 404);
    if (this.listCollections().length >= LIMITS.collections) throw new LumenError('limit_reached', 400, 'Too many collections');
    this.db.query('UPDATE collections SET deleted = 0, updated_at = ?, updated_by = ? WHERE id = ?').run(this.after(row.updated_at), this.deviceId, id);
    return this.getCollection(id);
  }

  listRecords(
    collectionId: string,
    options: { search?: string; limit?: number; offset?: number } = {}
  ): { records: StoredRecord[]; total: number } {
    this.getCollection(collectionId);
    const limit = Math.min(Math.max(options.limit ?? 100, 1), LIMITS.records);
    const offset = Math.max(options.offset ?? 0, 0);
    const search = options.search?.trim();
    const found = search ? recordsWith(this.db, search, collectionId) : undefined;
    const params: string[] = [collectionId, ...(found ? [JSON.stringify([...found.keys()])] : [])];
    const where = `FROM records WHERE collection_id = ? AND deleted = 0 ${found ? 'AND id IN (SELECT value FROM json_each(?))' : ''}`;
    // Records with the accents as typed come first, on every page.
    const first = found ? 'id IN (SELECT value FROM json_each(?)) DESC, ' : '';
    const total = (this.db.query(`SELECT COUNT(*) AS n ${where}`).get(...params) as { n: number }).n;
    const rows = this.db
      .query(`SELECT * ${where} ORDER BY ${first}created_at DESC, rowid DESC LIMIT ? OFFSET ?`)
      .all(...params, ...(found ? [JSON.stringify(asTyped(found))] : []), limit, offset) as RecordRow[];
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
    model?: string, options: { synthetic?: boolean; extra?: RecordData[]; before?: RecordData[] } = {}
  ): StoredRecord[] {
    const collection = this.getCollection(collectionId);
    // `extra` holds values without a field here, kept like those of a removed field.
    const parsed = items.map((item, index) => ({ ...options.extra?.[index], ...desktopRecord(collectionId, collection.fields, item) }));
    if (options.extra && parsed.some((data) => Buffer.byteLength(JSON.stringify(data)) > LIMITS.recordBytes)) {
      throw new LumenError('invalid_record', 400, 'Record is larger than 64 KiB');
    }
    // `before` holds links that a record had already. One that is gone since does not stop the record, as when it is edited.
    for (const [index, data] of parsed.entries()) parsed[index] = settleParent(this.db, { collectionId, data }, collection.fields, !options.before);
    for (const [index, data] of parsed.entries()) {
      checkHidden(data, options.before?.[index]);
      this.links.checkRelations(collection.fields, data, options.before?.[index]);
    }
    const synthetic = options.synthetic ? parsed.map(() => true) : undefined;
    const ids = this.insertRecords(collectionId, parsed, actor, { model, synthetic });
    return ids.map((id) => this.getRecord(id));
  }

  /** Snapshots can include values from fields that have since been edited or removed. */
  importRecords(collectionId: string, records: RecordData[], ids?: string[], synthetic?: boolean[], createdAt?: number[]) {
    if (records.length) this.insertRecords(collectionId, records, 'import', { ids, synthetic, createdAt });
  }

  private insertRecords(
    collectionId: string, parsed: RecordData[], actor: VersionContext['actor'],
    options: { ids?: string[]; model?: string; synthetic?: boolean[]; createdAt?: number[] }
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
    return this.db.transaction(() => this.links.adding(() =>
      parsed.map((data, index) => {
        const id = options.ids?.[index] ?? randomUUID();
        const time = this.now();
        withRecordScore(this, { id, collectionId, fields, data, actor, model: options.model }, () => {
          insert.run(id, collectionId, JSON.stringify(data), options.createdAt?.[index] ?? time, time, this.deviceId, options.synthetic?.[index] ? 1 : 0);
          this.links.index({ id, collectionId, data }, fields);
        });
        return id;
      })
    ))();
  }

  updateRecord(id: string, input: unknown, model?: string, actor: VersionContext['actor'] = model ? 'model' : 'user'): StoredRecord {
    const current = this.getRecord(id);
    const { fields } = this.getCollection(current.collectionId);
    const data = settleParent(this.db, { id, collectionId: current.collectionId, data: desktopRecord(current.collectionId, fields, input, current.data, current.data) }, fields, true, current.data);
    checkHidden(data, current.data);
    this.links.checkRelations(fields, data, current.data);
    withRecordScore(this, { id, collectionId: current.collectionId, fields, data, before: current.data, actor, model }, this.db.transaction(() => {
      this.db
        .query('UPDATE records SET data = ?, updated_at = ?, updated_by = ? WHERE id = ?')
        .run(JSON.stringify(data), this.after(current.updatedAt), this.deviceId, id);
      this.links.index({ id, collectionId: current.collectionId, data }, fields);
      followFields(this.db, id, data, actor, model, this.now());
    }));
    return this.getRecord(id);
  }

  /**
   * Changes only the named fields. `base` holds the values they had when the person began: a field
   * that got another value since is refused, and every other field keeps what it has now.
   */
  changeRecord(id: string, changes: unknown, base: unknown, model?: string): StoredRecord {
    const plain = (input: unknown): input is RecordData => typeof input === 'object' && input !== null && !Array.isArray(input);
    if (!plain(changes) || !plain(base)) throw new LumenError('invalid_request');
    return this.db.transaction(() => {
      const { data } = this.getRecord(id);
      for (const [key, value] of Object.entries(changes)) {
        if (!Object.hasOwn(base, key)) throw new LumenError('invalid_request');
        if (!sameValue(data[key], base[key]) && !sameValue(data[key], value)) throw new LumenError('record_changed', 409);
      }
      return this.updateRecord(id, { ...data, ...changes }, model);
    }).immediate();
  }

  /** A record that takes another's place keeps the day that one was made. */
  keepCreated(id: string, createdAt: number) {
    this.db.query('UPDATE records SET created_at = ? WHERE id = ?').run(createdAt, id);
  }

  /** Restores historical data on the current collection schema, retaining obsolete field values. */
  restoreRecord(id: string, before: RecordData, reconnect = true): StoredRecord {
    const current = this.db.query('SELECT * FROM records WHERE id = ?').get(id) as RecordRow | null;
    if (!current) throw new LumenError('not_found', 404);
    const collection = this.getCollection(current.collection_id);
    this.db.transaction(() => {
      const data = settleParent(this.db, { id, collectionId: collection.id, data: before }, collection.fields, false);
      if (!current.deleted) checkReturn(data, JSON.parse(current.data) as RecordData);
      this.db.query('UPDATE records SET data = ?, deleted = 0, updated_at = ?, updated_by = ? WHERE id = ?')
        .run(JSON.stringify(data), this.after(current.updated_at), this.deviceId, id);
      this.links.index({ id, collectionId: collection.id, data }, collection.fields);
      if (reconnect && current.deleted) this.links.reconnect([id]);
      followFields(this.db, id, data, 'user', undefined, this.now());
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
