import { RelationshipStore, RELATIONSHIPS_PER_RECORD, RELATIONSHIP_LABEL_MAX } from '../db/relationships';
import { cleanIcon, type Store } from '../db/store';
import { LumenError } from '../errors';
import { exportFacts, factsLeftOut, importFacts } from '../facts/copy';
import { redactStoredText } from '../secrets/redact';
import { fieldsSchema, LIMITS, relationIds, type Field, type RecordData, type RecordValue } from './fields';
import { type ImportPlace, placeImport, type SameRecords } from './import-places';
import { plainText } from './same-text';
import { COLLECTION_KINDS, type CollectionKind, isDefaultCollection } from './templates';

const FORMAT = 'lumen-export';
const VERSION = 1;
const FIELD_KEY = /^[a-z][a-z0-9_]{0,39}$/;
// A JSON string in the request may escape the entire document again. The metadata
// allowance covers 200 collections with maximum-size field labels and choices.
const MAX_DOCUMENT_BYTES = LIMITS.records * LIMITS.recordBytes + LIMITS.collections * 1024 * 1024;
export const MAX_IMPORT_BODY_BYTES = 2 * MAX_DOCUMENT_BYTES + 1024;

/** Which record a [[title]] in a text named. The title alone can name another one, or none after a rename. */
interface Wikilink { source: string; label: string; target: string }

export interface ExportedCollection {
  /** Ids let relation fields and values be relinked to the copies an import creates. */
  id?: string;
  recordIds?: string[];
  /** Aligned with records, including when an import assigns fresh ids. */
  synthetic?: boolean[];
  /** When each record was made, aligned with records. Older exports do not say. */
  createdAt?: number[];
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

function redactCollection(collection: ExportedCollection): { collection: ExportedCollection; keys: ReadonlyMap<string, string> } {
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
  return { keys, collection: {
    id: collection.id,
    recordIds: collection.recordIds,
    synthetic: collection.synthetic,
    createdAt: collection.createdAt,
    name: safeText(collection.name, 120),
    kind: collection.kind,
    icon: collection.icon && redactStoredText(collection.icon) === collection.icon ? collection.icon : undefined,
    fields,
    records,
  } };
}

export function exportData(store: Store, now = new Date()) {
  const exportedAt = now.toISOString();
  const snapshot = store.db.transaction(() => {
    const keysOf = new Map<string, ReadonlyMap<string, string>>();
    const collections = store.listCollections().map(({ id, name, kind, icon, fields }) => {
      // Keep the same order when the snapshot is imported.
      const records = store.listRecords(id, { limit: LIMITS.records }).records.reverse();
      const { collection, keys } = redactCollection({
        id,
        recordIds: records.map((record) => record.id),
        synthetic: records.some((record) => record.synthetic) ? records.map((record) => record.synthetic === true) : undefined,
        createdAt: records.map((record) => record.createdAt),
        name,
        kind,
        icon: icon ?? undefined,
        fields,
        records: records.map((record) => record.data),
      });
      for (const record of records) keysOf.set(record.id, keys);
      return collection;
    });
    const included = new Set(collections.flatMap((collection) => collection.recordIds ?? []));
    const relationships = new RelationshipStore(store.db, store.links)
      .edges(undefined, LIMITS.records * RELATIONSHIPS_PER_RECORD)
      .filter(({ source, target }) => included.has(source) && included.has(target))
      .map(({ source, target, label }) => ({ source, target, label: safeText(label, RELATIONSHIP_LABEL_MAX) }));
    const wikilinks = store.links.words().filter(({ source, target }) => included.has(source) && included.has(target))
      .map(({ source, label, target }): Wikilink => ({ source, label: safeText(label, LIMITS.text), target }));
    const facts = exportFacts(store.db, included, (record, field) => keysOf.get(record)?.get(field) ?? field);
    return { collections, relationships: relationships.length ? relationships : undefined, wikilinks: wikilinks.length ? wikilinks : undefined,
      facts: facts.length ? facts : undefined };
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
  // A record also keeps the values of fields removed since, so only its size is limited, as when it is saved.
  if (!entries.length ||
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

// What this version reads. Anything else in a file comes from a newer one, or was written by hand.
const PARTS = {
  document: ['format', 'version', 'exportedAt', 'collections', 'relationships', 'wikilinks', 'facts'],
  collection: ['id', 'recordIds', 'synthetic', 'createdAt', 'name', 'kind', 'icon', 'fields', 'records'],
  field: ['key', 'label', 'type', 'options', 'target'],
};
const filled = (value: unknown) => value !== null && value !== false && value !== '' && (typeof value !== 'object' || Object.keys(value).length > 0);
const unknownParts = (input: object, known: string[]) => Object.entries(input).flatMap(([key, value]) => known.includes(key) || !filled(value) ? [] : [key.slice(0, 40)]);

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
  const unread = new Set(unknownParts(document, PARTS.document));
  const collections: ExportedCollection[] = document.collections.map((collection: unknown) => {
    if (!object(collection) || typeof collection.name !== 'string' || !collection.name.trim() ||
      collection.name.length > 120 || !Array.isArray(collection.records)) throw new LumenError('invalid_import');
    const kind = COLLECTION_KINDS.find((item) => item === collection.kind);
    const fields = fieldsSchema.safeParse(collection.fields);
    if (!kind || !fields.success) throw new LumenError('invalid_import');
    for (const part of [...unknownParts(collection, PARTS.collection), ...(collection.fields as object[]).flatMap((field) => unknownParts(field, PARTS.field))]) unread.add(part);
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
    // Like the ids, days that no longer fit the records, such as after an edit by hand, are left out.
    const createdAt = Array.isArray(collection.createdAt) && collection.createdAt.length === collection.records.length &&
      collection.createdAt.every((at) => Number.isSafeInteger(at) && at >= 0 && validTimestamp(at))
      ? (collection.createdAt as number[])
      : undefined;
    const icon = collection.icon ?? undefined;
    if (icon !== undefined && typeof icon !== 'string') throw new LumenError('invalid_import');
    // Checked here too, because a built-in collection keeps its own icon and would pass over a damaged one.
    try { if (icon) cleanIcon(icon); } catch { throw new LumenError('invalid_import'); }
    return { id, recordIds, synthetic, createdAt, name: collection.name.trim(), kind, icon, fields: fields.data, records: collection.records.map(readRecord) };
  });
  const relationships = document.relationships === undefined ? [] : document.relationships;
  if (!Array.isArray(relationships) || relationships.length > recordCount * RELATIONSHIPS_PER_RECORD) {
    throw new LumenError('invalid_import');
  }
  const wikilinks = document.wikilinks === undefined ? [] : document.wikilinks;
  if (!Array.isArray(wikilinks) || wikilinks.some((link: unknown) => !object(link) ||
    [link.source, link.label, link.target].some((part) => typeof part !== 'string' || part.length > LIMITS.text))) throw new LumenError('invalid_import');
  // Exports made before facts existed have none. Each fact is checked when it is read back.
  return { collections, relationships, wikilinks: wikilinks as Wikilink[], facts: document.facts, unread: [...unread].slice(0, 20) };
}

const redactRecord = (data: RecordData) => Object.fromEntries(Object.entries(data)
  .map(([key, value]) => [key, typeof value === 'string' ? redactRecordText(value) : value]));

/** One line of what an import would do. */
export interface ImportLine {
  name: string;
  /** The collection it goes into. Absent when it becomes a new one. */
  into?: string;
  records: number;
  /** How many of them look the same as a record already there. */
  same: number;
  /** Fields the collection gets. */
  added: Field[];
  /** Why a built-in collection from the file becomes one of its own. */
  because?: ImportPlace['because'];
  twin?: ImportPlace['twin'];
  /** Records here that keep their own facts, and how many facts only the file has for each, or says more about. */
  facts?: { record: string; count: number }[];
}

/** What an import would do. When records are here already, `again` says what adding them too would do. */
export interface ImportPreview {
  collections: ImportLine[];
  again?: ImportLine[];
  /** Direct links of the file between records that are both here already, and that are not here. They are not added. */
  links?: number;
  /** Parts of the file that this version cannot read, by the names they have there. */
  unread?: string[];
}

function linksGone(store: Store, items: ExportedCollection[], places: ImportPlace[], relationships: unknown[]) {
  const here = new Map(places.flatMap(({ records }, index) => records.flatMap(({ id, same }, at) => {
    const old = items[index]!.recordIds?.[at];
    return same && old ? [[old, id] as const] : [];
  })));
  if (!here.size) return 0;
  // Which end comes first does not matter, as when a link is made. Labels are compared as an export writes them.
  const key = (a: string, b: string, label: string) => JSON.stringify([...[a, b].sort(), label.toLowerCase()]);
  const known = new Set(new RelationshipStore(store.db, store.links).edges(undefined, LIMITS.records * RELATIONSHIPS_PER_RECORD)
    .map(({ source, target, label }) => key(source, target, safeText(label, RELATIONSHIP_LABEL_MAX))));
  return new Set(relationships.flatMap((edge) => {
    if (!object(edge)) return [];
    const [source, target] = [here.get(String(edge.source)), here.get(String(edge.target))];
    const link = source && target && key(source, target, String(edge.label));
    return link && !known.has(link) ? [link] : [];
  })).size;
}

/** Looks at a file without importing anything. */
export function previewImport(store: Store, content: unknown): ImportPreview {
  const { collections, relationships, facts, unread } = readSnapshot(content);
  const inFile = new Set(collections.flatMap(({ recordIds }) => recordIds ?? []));
  const lines = (places: ImportPlace[]) => {
    const left = factsLeftOut(store.db, facts, new Map(places.flatMap(({ records }, index) => records.flatMap((record, at) => {
      const old = record.same && collections[index]!.recordIds?.[at];
      return old ? [[old, record.id] as const] : [];
    }))), inFile);
    return places.flatMap(({ id, name, fresh, records, added, because, twin, idle }, index): ImportLine[] => {
      if (idle) return [];
      const { recordIds, fields, records: rows } = collections[index]!;
      const kept = (recordIds ?? []).flatMap((old, at) => {
        const count = left.get(old);
        return count ? [{ record: String(rows[at]![fields[0]!.key] ?? '').trim(), count }] : [];
      });
      return [{ name, ...(!fresh && { into: id }), records: records.length, same: records.filter((record) => record.same).length, added,
        ...(because && { because }), ...(twin && { twin }), ...(kept.length && { facts: kept }) }];
    });
  };
  const places = placeImport(store, collections, 'skip', redactRecord);
  const first = lines(places);
  const links = linksGone(store, collections, places, relationships);
  return { collections: first, ...(first.some((line) => line.same) && { again: lines(placeImport(store, collections, 'add', redactRecord)) }), ...(links && { links }), ...(unread.length && { unread }) };
}

/** `same` says what happens to records that look the same as one already here. Without it, an import that finds some stops. */
export function importData(store: Store, content: unknown, same?: SameRecords) {
  const { collections, relationships, wikilinks, facts, unread } = readSnapshot(content);
  return store.db.transaction(() => store.links.adding(() => {
    const places = placeImport(store, collections, same ?? 'skip', redactRecord);
    const left = places.reduce((total, { records }) => total + records.filter((record) => record.same).length, 0);
    if (!same && (left || places.some(({ twin }) => twin?.same))) throw new LumenError('import_same', 409);
    const ids = new Map(places.flatMap(({ records }, index) => records.flatMap(({ id }, at) => {
      const old = collections[index]!.recordIds?.[at];
      return old ? [[old, id] as const] : [];
    })));
    const added = new Set<string>();
    let touched = 0;
    for (const [index, place] of places.entries()) {
      const item = collections[index]!;
      if (place.fresh) store.createCollection({ name: place.name, fields: place.fields, icon: item.icon, id: place.id });
      else if (isDefaultCollection(place.id) && !place.idle) store.widenBuiltIn(place.id, place.fields);
      const fresh = place.records.flatMap((record, at) => record.same ? [] : [{ ...record, at }]);
      const links = item.fields.filter((field) => field.type === 'relation' && place.fields.some(({ key, type }) => key === field.key && type === 'relation'));
      const data = fresh.map((record) => ({ ...record.data, ...Object.fromEntries(links.flatMap(({ key }) => {
        const mapped = relationIds(item.records[record.at]![key]).flatMap((id) => ids.get(id) ?? []);
        return mapped.length ? [[key, mapped.join(',')]] : [];
      })) }));
      const pick = <Value,>(values: Value[] | undefined) => values && fresh.map(({ at }) => values[at]!);
      store.importRecords(place.id, data, fresh.map(({ id }) => id), pick(item.synthetic), pick(item.createdAt));
      for (const { id } of fresh) added.add(id);
      if (place.fresh || fresh.length) touched += 1;
    }
    store.links.reconnect([...added]);
    pointWikilinks(store, collections, places, added, ids, wikilinks);
    const links = new RelationshipStore(store.db, store.links);
    for (const edge of relationships) {
      if (!object(edge) || typeof edge.source !== 'string' || typeof edge.target !== 'string' ||
        typeof edge.label !== 'string' || edge.label.length > RELATIONSHIP_LABEL_MAX) throw new LumenError('invalid_import');
      const sourceId = ids.get(edge.source);
      const targetId = ids.get(edge.target);
      if (!sourceId || !targetId || sourceId === targetId) throw new LumenError('invalid_import');
      // Between two records that were here already, a link that is missing was removed here.
      if (!added.has(sourceId) && !added.has(targetId)) continue;
      // A direct link remains independently editable even if a field also joins these records.
      links.create({ sourceId, targetId, label: edge.label, originRef: 'import' }, true);
    }
    importFacts(store, facts, ids, added);
    return { collections: touched, records: added.size, same: left, ...(unread.length && { unread }) };
  })).immediate();
}

/**
 * A [[title]] in an imported text names a record of the same file, even when one here has that title too.
 * Newer exports say which one it was. For older ones the title decides, as it does inside Lumen.
 */
function pointWikilinks(store: Store, items: ExportedCollection[], places: ImportPlace[], added: ReadonlySet<string>, ids: ReadonlyMap<string, string>, wikilinks: Wikilink[]) {
  const exact = new Map(wikilinks.flatMap(({ source, label, target }) => {
    const [from, to] = [ids.get(source), ids.get(target)];
    return from && to ? [[JSON.stringify([from, plainText(label)]), to] as const] : [];
  }));
  const titles = new Map<string, { id: string; place: number; made: number }[]>();
  for (const [place, { records }] of places.entries()) for (const [at, { id }] of records.entries()) {
    const title = items[place]!.records[at]![items[place]!.fields[0]!.key];
    if (typeof title !== 'string' || !title.trim()) continue;
    const key = plainText(title.trim());
    const entry = { id, place, made: items[place]!.createdAt?.[at] ?? 0 };
    const known = titles.get(key);
    if (known) known.push(entry); else titles.set(key, [entry]);
  }
  for (const [place, { records }] of places.entries()) for (const { id } of records) {
    if (!added.has(id)) continue;
    store.links.pointWords(id, (label) => exact.get(JSON.stringify([id, plainText(label)])) ?? titles.get(plainText(label))
      ?.filter((entry) => entry.id !== id).sort((a, b) => Number(b.place === place) - Number(a.place === place) || a.made - b.made)[0]?.id);
  }
}
