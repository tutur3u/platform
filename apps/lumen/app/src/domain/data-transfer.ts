import { RelationshipStore, RELATIONSHIPS_PER_RECORD, RELATIONSHIP_LABEL_MAX } from '../db/relationships';
import type { Store } from '../db/store';
import { LumenError } from '../errors';
import { redactStoredText } from '../secrets/redact';
import { fieldsSchema, LIMITS, relationIds, type Field, type RecordData, type RecordValue } from './fields';
import { COLLECTION_KINDS, type CollectionKind } from './templates';

const FORMAT = 'lumen-export';
const VERSION = 1;
const FIELD_KEY = /^[a-z][a-z0-9_]{0,39}$/;
// A JSON string in the request may escape the entire document again. The metadata
// allowance covers 200 collections with maximum-size field labels and choices.
const MAX_DOCUMENT_BYTES = LIMITS.records * LIMITS.recordBytes + LIMITS.collections * 1024 * 1024;
export const MAX_IMPORT_BODY_BYTES = 2 * MAX_DOCUMENT_BYTES + 1024;

interface ExportedCollection {
  /** Ids let relation fields and values be relinked to the copies an import creates. */
  id?: string;
  recordIds?: string[];
  /** Aligned with records, including when an import assigns fresh ids. */
  synthetic?: boolean[];
  name: string;
  kind: CollectionKind;
  icon?: string;
  fields: Field[];
  records: RecordData[];
}

function safeText(text: string, limit: number) {
  return redactStoredText(text).slice(0, limit);
}

function redactRecordText(value: string) {
  const redacted = redactStoredText(value);
  if (value === redacted) return value;
  if (Buffer.byteLength(redacted) <= Buffer.byteLength(value) && redacted.length <= LIMITS.longtext) return redacted;
  return '***';
}

function redactCollection(collection: ExportedCollection): ExportedCollection {
  const occupied = new Set(collection.fields.map((field) => field.key));
  for (const record of collection.records) {
    for (const key of Object.keys(record)) occupied.add(key);
  }
  const keys = new Map<string, string>();
  let next = 1;
  for (const key of occupied) {
    if (redactStoredText(key) === key) continue;
    let replacement: string;
    do {
      replacement = `r_${(next++).toString(36)}`;
    } while (occupied.has(replacement));
    keys.set(key, replacement);
  }
  const fields = collection.fields.map((field) => ({
    type: field.type,
    key: keys.get(field.key) ?? field.key,
    label: safeText(field.label, 80),
    options: field.options?.map((option) => safeText(option, 80)),
    target: field.target,
  }));
  const records = collection.records.map((record) => Object.fromEntries(Object.entries(record).map(([key, value]) => [
    keys.get(key) ?? key,
    typeof value === 'string' ? redactRecordText(value) : value,
  ])));
  return {
    id: collection.id,
    recordIds: collection.recordIds,
    synthetic: collection.synthetic,
    name: safeText(collection.name, 120),
    kind: collection.kind,
    icon: collection.icon && redactStoredText(collection.icon) === collection.icon ? collection.icon : undefined,
    fields,
    records,
  };
}

export function exportData(store: Store, now = new Date()) {
  const exportedAt = now.toISOString();
  const snapshot = store.db.transaction(() => {
    const collections = store.listCollections().map(({ id, name, kind, icon, fields }) => {
      // Keep the same order when the snapshot is imported.
      const records = store.listRecords(id, { limit: LIMITS.records }).records.reverse();
      return redactCollection({
        id,
        recordIds: records.map((record) => record.id),
        synthetic: records.some((record) => record.synthetic) ? records.map((record) => record.synthetic === true) : undefined,
        name,
        kind,
        icon: icon ?? undefined,
        fields,
        records: records.map((record) => record.data),
      });
    });
    const included = new Set(collections.flatMap((collection) => collection.recordIds ?? []));
    const relationships = new RelationshipStore(store.db, store.links)
      .edges(undefined, LIMITS.records * RELATIONSHIPS_PER_RECORD)
      .filter(({ source, target }) => included.has(source) && included.has(target))
      .map(({ source, target, label }) => ({ source, target, label: safeText(label, RELATIONSHIP_LABEL_MAX) }));
    return { collections, relationships: relationships.length ? relationships : undefined };
  })();
  return {
    fileName: `lumen-export-${exportedAt.slice(0, 10)}.json`,
    content: JSON.stringify({ format: FORMAT, version: VERSION, exportedAt, ...snapshot }),
  };
}

function object(input: unknown): input is Record<string, unknown> {
  return typeof input === 'object' && input !== null && !Array.isArray(input);
}

function recordValue(value: unknown): value is RecordValue {
  return value === null || typeof value === 'boolean'
    || (typeof value === 'number' && Number.isFinite(value))
    || (typeof value === 'string' && value.length <= LIMITS.longtext);
}

function readRecord(input: unknown): RecordData {
  if (!object(input)) throw new LumenError('invalid_import');
  const entries = Object.entries(input);
  if (!entries.length || entries.length > LIMITS.fields ||
    entries.some(([key, value]) => !FIELD_KEY.test(key) || !recordValue(value)) ||
    Buffer.byteLength(JSON.stringify(input)) > LIMITS.recordBytes) {
    throw new LumenError('invalid_import');
  }
  return input as RecordData;
}

function validTimestamp(value: unknown) {
  if (typeof value === 'string') return Number.isFinite(Date.parse(value));
  return typeof value === 'number' && Number.isFinite(new Date(value).getTime());
}

function readSnapshot(content: unknown) {
  if (typeof content !== 'string') throw new LumenError('invalid_import');
  if (Buffer.byteLength(content) > MAX_DOCUMENT_BYTES) throw new LumenError('limit_reached', 413);
  let document: unknown;
  try {
    document = JSON.parse(content);
  } catch {
    throw new LumenError('invalid_import');
  }
  if (!object(document) || document.format !== FORMAT || document.version !== VERSION ||
    !validTimestamp(document.exportedAt) ||
    !Array.isArray(document.collections)) throw new LumenError('invalid_import');
  if (document.collections.length > LIMITS.collections) throw new LumenError('limit_reached');

  let recordCount = 0;
  const collections: ExportedCollection[] = document.collections.map((collection: unknown) => {
    if (!object(collection) || typeof collection.name !== 'string' || !collection.name.trim() ||
      collection.name.length > 120 || !Array.isArray(collection.records)) throw new LumenError('invalid_import');
    const kind = COLLECTION_KINDS.find((item) => item === collection.kind);
    const fields = fieldsSchema.safeParse(collection.fields);
    if (!kind || !fields.success) throw new LumenError('invalid_import');
    recordCount += collection.records.length;
    if (recordCount > LIMITS.records) throw new LumenError('limit_reached');
    const id = typeof collection.id === 'string' && collection.id.length <= 64 ? collection.id : undefined;
    const recordIds = Array.isArray(collection.recordIds) && collection.recordIds.length === collection.records.length &&
      collection.recordIds.every((item) => typeof item === 'string' && item.length <= 64)
      ? (collection.recordIds as string[])
      : undefined;
    const synthetic = collection.synthetic;
    if (synthetic !== undefined && (!Array.isArray(synthetic) || synthetic.length !== collection.records.length ||
      synthetic.some((flag) => typeof flag !== 'boolean'))) throw new LumenError('invalid_import');
    const icon = collection.icon ?? undefined;
    if (icon !== undefined && typeof icon !== 'string') throw new LumenError('invalid_import');
    return { id, recordIds, synthetic, name: collection.name.trim(), kind, icon, fields: fields.data, records: collection.records.map(readRecord) };
  });
  const relationships = document.relationships === undefined ? [] : document.relationships;
  if (!Array.isArray(relationships) || relationships.length > recordCount * RELATIONSHIPS_PER_RECORD) {
    throw new LumenError('invalid_import');
  }
  return { collections, relationships };
}

export function importData(store: Store, content: unknown) {
  const { collections, relationships } = readSnapshot(content);
  const suffix = ' (imported)';
  // Relations point at the copies this import creates; one into a collection or record
  // outside the snapshot becomes a text field, and its values are dropped.
  const collectionIds = new Map<string, string>();
  const recordIds = new Map<string, string>();
  for (const item of collections) {
    if (item.id) collectionIds.set(item.id, crypto.randomUUID());
    for (const id of item.recordIds ?? []) recordIds.set(id, crypto.randomUUID());
  }
  return store.db.transaction(() => {
    let records = 0;
    for (const item of collections) {
      const name = item.kind === 'dataset' ? item.name : item.name.slice(0, 120 - suffix.length).trimEnd() + suffix;
      const fields = item.fields.map((field): Field => {
        if (field.type !== 'relation') return field;
        const target = field.target && collectionIds.get(field.target);
        return target ? { ...field, target } : { type: 'text', key: field.key, label: field.label };
      });
      const data = item.records.map((record) => {
        const copy = { ...record };
        for (const field of item.fields) {
          if (field.type !== 'relation' || copy[field.key] === undefined) continue;
          const mapped = fields.find((entry) => entry.key === field.key)?.type === 'relation'
            ? relationIds(copy[field.key]).flatMap((id) => recordIds.get(id) ?? [])
            : [];
          if (mapped.length) copy[field.key] = mapped.join(',');
          else delete copy[field.key];
        }
        return copy;
      });
      const fresh = store.createCollection({ name, fields, icon: item.icon, id: item.id && collectionIds.get(item.id) });
      store.importRecords(fresh.id, data, item.recordIds?.map((id) => recordIds.get(id) as string), item.synthetic);
      records += item.records.length;
    }
    store.links.reconnect([...recordIds.values()]);
    const links = new RelationshipStore(store.db, store.links);
    for (const edge of relationships) {
      if (!object(edge) || typeof edge.source !== 'string' || typeof edge.target !== 'string' ||
        typeof edge.label !== 'string' || edge.label.length > RELATIONSHIP_LABEL_MAX) throw new LumenError('invalid_import');
      const sourceId = recordIds.get(edge.source);
      const targetId = recordIds.get(edge.target);
      if (!sourceId || !targetId || sourceId === targetId) throw new LumenError('invalid_import');
      // A direct link remains independently editable even if a field also joins these records.
      links.create({ sourceId, targetId, label: edge.label }, true);
    }
    return { collections: collections.length, records };
  }).immediate();
}
