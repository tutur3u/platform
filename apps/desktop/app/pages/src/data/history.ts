import { comingBack } from '../db/organization-fields';
import type { Store } from '../db/store';
import { LIMITS } from '../domain/fields';
import { LumenError } from '../errors';
import type { DatasetSnapshot, RecordVersion } from './history-types';
import { withVersionContext } from './history-context';

export const VERSION_COLUMNS = `
  id, record_id AS recordId, collection_id AS collectionId, ts, data, deleted,
  actor, kind, raw_id AS rawId, lens, model, fields, score, base_version AS baseVersion,
  (SELECT synthetic FROM records WHERE records.id = record_versions.record_id) AS synthetic`;

type VersionRow = Omit<RecordVersion, 'data' | 'deleted' | 'synthetic' | 'lens' | 'fields'> & {
  data: string; deleted: number; synthetic: number; lens: string | null; fields: string | null;
};

export function versionValue(row: VersionRow): RecordVersion {
  return {
    ...row, synthetic: Boolean(row.synthetic), data: JSON.parse(row.data), deleted: Boolean(row.deleted),
    lens: row.lens ? JSON.parse(row.lens) : null, fields: row.fields ? JSON.parse(row.fields) : null,
  };
}

export class HistoryStore {
  private readonly db;

  constructor(private readonly store: Store) {
    this.db = store.db;
  }

  get start() {
    const row = this.db.query("SELECT value FROM meta WHERE key = 'history.start'").get() as { value: string };
    return Number(row.value);
  }

  list(recordId: string, before = Number.MAX_SAFE_INTEGER, limit = 100) {
    const rows = this.db.query(
      `SELECT ${VERSION_COLUMNS} FROM record_versions WHERE record_id = ? AND id < ? ORDER BY id DESC LIMIT ?`
    ).all(recordId, before, limit + 1) as VersionRow[];
    return { versions: rows.slice(0, limit).map(versionValue), next: rows.length > limit ? rows[limit - 1]!.id : null };
  }

  latest(recordId: string) {
    return this.list(recordId, Number.MAX_SAFE_INTEGER, 1).versions[0];
  }

  find(recordId: string, id: number) {
    const row = this.db.query(`SELECT ${VERSION_COLUMNS} FROM record_versions WHERE record_id = ? AND id = ?`)
      .get(recordId, id) as VersionRow | null;
    if (!row) throw new LumenError('not_found', 404);
    return versionValue(row);
  }

  /** Adds a version that repeats an earlier one. `expect` is the newest version the person saw. */
  restore(recordId: string, id: number, reconnect = true, expect?: number) {
    const version = this.find(recordId, id);
    if (version.deleted) throw new LumenError('history_deleted_version', 409);
    if (expect !== undefined && this.latest(recordId)?.id !== expect) throw new LumenError('record_changed', 409);
    return this.db.transaction(() => {
      const data = comingBack(this.store, recordId, version);
      return withVersionContext(this.db, {
        ...version, baseVersion: version.id, actor: 'user', kind: 'restore',
      }, () => this.store.restoreRecord(recordId, data, reconnect));
    })();
  }

  /** A restore with what taking it back needs: the version from before, and the one it made. */
  restoreWithUndo(recordId: string, id: number, expect?: number) {
    return this.db.transaction(() => {
      const previous = this.latest(recordId);
      const record = this.restore(recordId, id, true, expect);
      const made = this.latest(recordId);
      return { ...record, undo: previous && !previous.deleted && made ? { id: previous.id, expect: made.id } : null };
    }).immediate();
  }

  /** Give Undo the exact deletion versions. A second delete cannot reuse a stale receipt. */
  deleteWithUndo(ids: unknown) {
    if (!Array.isArray(ids) || ids.length > LIMITS.bulk || ids.some((id) => typeof id !== 'string')) {
      throw new LumenError('invalid_request');
    }
    return this.db.transaction(() => {
      const live = [...new Set<string>(ids)].filter((id) =>
        this.db.query('SELECT 1 FROM records WHERE id = ? AND deleted = 0').get(id));
      const deleted = live.reduce((n, id) => n + this.deleteAs(id, 'user'), 0);
      const undo = live.map((id) => {
        const version = this.latest(id);
        if (!version?.deleted) throw new LumenError('invalid_request');
        return { id, version: version.id };
      });
      return { deleted, undo };
    }).immediate();
  }

  /** Without this, a deleted version could not say who deleted it. */
  deleteAs(id: string, actor: 'user' | 'model', model: string | null = null) {
    const latest = this.latest(id);
    return withVersionContext(this.db, {
      actor, kind: 'delete', model, rawId: latest?.rawId, lens: latest?.lens, baseVersion: latest?.id,
    }, () => this.store.deleteRecords([id]));
  }

  undoDelete(items: unknown) {
    if (!Array.isArray(items) || !items.length || items.length > LIMITS.bulk) throw new LumenError('invalid_request');
    return this.db.transaction(() => {
      const { n } = this.db.query('SELECT COUNT(*) AS n FROM records WHERE deleted = 0').get() as { n: number };
      if (n + items.length > LIMITS.records) throw new LumenError('limit_reached');
      const restored = items.map((item) => {
        if (!item || typeof item.id !== 'string' || !Number.isSafeInteger(item.version)) throw new LumenError('invalid_request');
        const [latest, previous] = this.list(item.id, Number.MAX_SAFE_INTEGER, 2).versions;
        if (!latest?.deleted || latest.id !== item.version || !previous || previous.deleted) {
          throw new LumenError('history_deleted_version', 409);
        }
        return this.restore(item.id, previous.id, false);
      });
      this.store.links.reconnect(restored.map((record) => record.id));
      return restored;
    }).immediate();
  }

  /** Read a single graph node with the field definitions that applied at this time. */
  at(recordId: string, at: number) {
    const row = this.db.query(`
      SELECT r.data, r.deleted, r.collection_id AS collectionId, c.name, c.kind, c.fields,
             c.deleted AS hidden, original.synthetic
      FROM record_versions r JOIN records original ON original.id = r.record_id
      JOIN collection_versions c ON c.id = (SELECT id FROM collection_versions
        WHERE collection_id = r.collection_id AND ts <= ? ORDER BY ts DESC, id DESC LIMIT 1)
      WHERE r.record_id = ? AND r.ts <= ? ORDER BY r.id DESC LIMIT 1
    `).get(at, recordId, at) as {
      data: string; deleted: number; hidden: number; collectionId: string; name: string;
      kind: string; fields: string; synthetic: number;
    } | null;
    if (!row || row.deleted || row.hidden) throw new LumenError('history_snapshot_missing', 404);
    return {
      data: JSON.parse(row.data), synthetic: Boolean(row.synthetic),
      collection: { id: row.collectionId, name: row.name, kind: row.kind, fields: JSON.parse(row.fields) },
    };
  }

  snapshot(collectionId: string, at: number, limit = 10_000): DatasetSnapshot {
    const collection = this.db.query(`
      SELECT collection_id AS id, name, fields, kind, deleted FROM collection_versions
      WHERE collection_id = ? AND ts <= ? ORDER BY ts DESC, id DESC LIMIT 1
    `).get(collectionId, at) as (Omit<DatasetSnapshot['collection'], 'fields'> & { fields: string; deleted: number }) | null;
    if (!collection || collection.deleted) throw new LumenError('history_snapshot_missing', 404);
    const rows = this.db.query(`
      SELECT ${VERSION_COLUMNS} FROM record_versions
      WHERE id IN (SELECT MAX(id) FROM record_versions WHERE record_id IN (SELECT record_id FROM record_versions WHERE collection_id = ?1) AND ts <= ?2 GROUP BY record_id)
      AND collection_id = ?1 AND deleted = 0 ORDER BY id DESC LIMIT ?3
    `).all(collectionId, at, limit + 1) as VersionRow[];
    return {
      at,
      collection: { id: collection.id, name: collection.name, fields: JSON.parse(collection.fields), kind: collection.kind },
      records: rows.slice(0, limit).map(versionValue), truncated: rows.length > limit,
    };
  }
}
