import type { Store } from '../db/store';
import type { ExportedCollection } from './data-transfer';
import { desktopRecord } from './desktop-records';
import { pointBlocks } from './entry-blocks';
import { type Field, LIMITS, parseRecord, type RecordData, relationIds, type RecordValue } from './fields';
import { plainText } from './same-text';
import { isDefaultCollection } from './templates';

/** What happens to records that look the same as one already here. */
export type SameRecords = 'skip' | 'add';

/** Where one collection of an export goes. */
export interface ImportPlace {
  /** The collection it goes into, or the new id of the one it becomes. */
  id: string;
  name: string;
  fresh: boolean;
  /** The fields that collection has afterwards, and those of them that are added to it. */
  fields: Field[];
  added: Field[];
  /** Its records, without the ids of linked records, and the ids they get here. */
  records: { data: RecordData; id: string; same: boolean }[];
  /** The built-in collection that could not take it, and the field that differs. Without a field, it would refuse a record. */
  because?: { from: string; field?: Field };
  /** For a new collection: the one here with the same name, and how many of its records that holds. Unknown when their fields differ. */
  twin?: { name: string; same?: number };
  /** An empty built-in collection that does not fit the one here. There is nothing to bring, so it is left out. */
  idle?: boolean;
}

const NAME = 120;
const SUFFIX = / \(imported(?: \d+)?\)$/;
/** A name without what an earlier import added to it. */
const bare = (name: string) => name.replace(SUFFIX, '');
const alike = (name: string) => plainText(bare(name).slice(0, NAME - 15).trimEnd());

/** Gives a new collection a name no other one has. A built-in one always says that it was imported. */
function freeName(item: ExportedCollection, taken: Set<string>) {
  for (let n = builtIn(item) || item.kind !== 'dataset' ? 1 : 0; ; n += 1) {
    const suffix = n > 1 ? ` (imported ${n})` : ' (imported)';
    const name = n ? bare(item.name).slice(0, NAME - suffix.length).trimEnd() + suffix : item.name;
    if (taken.has(plainText(name))) continue;
    taken.add(plainText(name));
    return name;
  }
}

const KINDS: Partial<Record<ExportedCollection['kind'], string>> = { notes: 'default-notes', tasks: 'default-tasks', contacts: 'default-contacts' };

/** A block in a text that shows records of a collection of the same file shows them from where that one goes. */
const withBlocks = (data: RecordData, ids: ReadonlyMap<string, string>) =>
  Object.fromEntries(Object.entries(data).map(([key, value]) => [key, typeof value === 'string' ? pointBlocks(value, ids) : value]));

/** The built-in collection this was exported from. Older exports have no ids, only kinds. */
const builtIn = (item: ExportedCollection) => (item.id && isDefaultCollection(item.id) ? item.id : item.id ? undefined : KINDS[item.kind]);

const withoutLinks = (data: RecordData, fields: Field[]) => {
  const links = new Set(fields.flatMap(({ key, type }) => type === 'relation' ? [key] : []));
  return Object.fromEntries(Object.entries(data).filter(([key]) => !links.has(key)));
};

/**
 * A value the file holds for a field it no longer has stays with the record, hidden. Where the collection
 * here links records under that key it would be read as links to them, so it gets a key of its own.
 */
function apart(data: RecordData, fields: Field[], file: Field[]) {
  const links = fields.filter(({ key, type }) => type === 'relation' && Object.hasOwn(data, key) && file.every((field) => field.key !== key));
  if (!links.length) return data;
  const taken = new Set([...Object.keys(data), ...fields.map(({ key }) => key)]);
  const moved = new Map(links.map(({ key }) => {
    let free = key;
    for (let n = 2; taken.has(free); n += 1) free = `${key.slice(0, 36)}_${n}`;
    taken.add(free);
    return [key, free] as const;
  }));
  return Object.fromEntries(Object.entries(data).flatMap(([key, value]) => moved.has(key) && (value === null || value === '') ? [] : [[moved.get(key) ?? key, value]]));
}

/** Fields of a collection here with those of the export, or the first that differs too much. */
function together(here: Field[], file: Field[]): { fields: Field[]; added: Field[] } | { field: Field } {
  const fields = [...here];
  const added: Field[] = [];
  for (const field of file) {
    const at = fields.findIndex(({ key }) => key === field.key);
    const own = fields[at];
    if (!own) {
      if (fields.length >= LIMITS.fields) return { field };
      fields.push(field);
      added.push(field);
      continue;
    }
    if (own.type !== field.type || own.target !== field.target) return { field: own };
    const options = [...new Set([...own.options ?? [], ...field.options ?? []])];
    if (options.length > 30) return { field: own };
    if (options.length > (own.options?.length ?? 0)) fields[at] = { ...own, options };
  }
  return { fields, added };
}

/**
 * Decides where each collection of an export goes, without changing anything. A built-in one goes into
 * the built-in one here when its fields and records fit; everything else becomes a collection of its own,
 * unless the same one with the same records is here already and `same` says to leave those out.
 * An empty collection that would only repeat one here is never made.
 */
export function placeImport(store: Store, items: ExportedCollection[], same: SameRecords, redact: (data: RecordData) => RecordData): ImportPlace[] {
  const here = store.listCollections();
  const ids = items.map(() => crypto.randomUUID());
  // The places each one could go, the best first. After the last it becomes a new collection.
  const options = items.map((item) => [
    ...here.filter(({ id }) => id === builtIn(item)),
    ...(same === 'skip' || !item.records.length ? here.filter(({ id, name }) => !isDefaultCollection(id) && alike(name) === alike(item.name)) : []),
  ]);
  const because: ImportPlace['because'][] = items.map(() => undefined);
  const twins: ImportPlace['twin'][] = items.map(() => undefined);
  const compare = comparer(store, redact);

  // A collection that moves elsewhere can take the target of another one's links with it, so this starts again then.
  for (;;) {
    const collections = new Map(items.flatMap((item, index) => item.id ? [[item.id, options[index]![0]?.id ?? ids[index]!] as const] : []));
    const places: ImportPlace[] = [];
    let moved = false;
    const elsewhere = (index: number, field?: Field, held?: number) => {
      const { id, name } = options[index]!.shift()!;
      if (isDefaultCollection(id)) because[index] = { from: id, ...(field && { field }) };
      else if (!twins[index] || (held ?? 0) > (twins[index].same ?? 0)) twins[index] = { name, ...(held && { same: held }) };
      moved = true;
    };
    for (const [index, item] of items.entries()) {
      const into = options[index]![0];
      // Links into a collection that is not in the file become text, and their values are dropped.
      const fields = item.fields.map((field): Field => {
        if (field.type !== 'relation') return field;
        const target = field.target && collections.get(field.target);
        return target ? { ...field, target } : { type: 'text', key: field.key, label: field.label };
      });
      const place: ImportPlace = { id: into?.id ?? ids[index]!, name: into?.name ?? items[index]!.name, fresh: !into, fields, added: [], because: because[index], twin: into ? undefined : twins[index],
        records: item.records.map((record) => ({ data: withBlocks(withoutLinks(record, item.fields), collections), id: crypto.randomUUID(), same: false })) };
      places.push(place);
      if (!into) continue;
      const joined = together(into.fields, fields);
      const twice = places.some((other) => other !== place && !other.idle && other.id === into.id);
      if (isDefaultCollection(into.id) && !item.records.length && (twice || 'field' in joined)) {
        Object.assign(place, { fields: into.fields, idle: true });
        continue;
      }
      if (twice) { elsewhere(index); continue; }
      if ('field' in joined) { elsewhere(index, joined.field); continue; }
      if (!isDefaultCollection(into.id) && joined.added.length) { elsewhere(index); continue; }
      Object.assign(place, joined);
      for (const record of place.records) record.data = apart(record.data, place.fields, item.fields);
      if (isDefaultCollection(into.id) && !place.records.every(({ data }) => fits(into.id, place.fields, data))) elsewhere(index);
    }
    if (moved) continue;
    if (same === 'skip') compare(places, items);
    for (const [index, place] of places.entries()) {
      // Only a whole copy can be left out: part of one would tear its records apart.
      if (!place.fresh && !isDefaultCollection(place.id) && place.records.some((record) => !record.same)) {
        elsewhere(index, undefined, place.records.filter((record) => record.same).length);
      }
    }
    if (moved) continue;
    const taken = new Set(here.map(({ name }) => plainText(name)));
    for (const [index, place] of places.entries()) if (place.fresh) place.name = freeName(items[index]!, taken);
    return places;
  }
}

/** Whether a built-in collection would keep this record as it is. It is only checked: importing never rewrites a value. */
function fits(id: string, all: Field[], data: RecordData) {
  const fields = all.filter(({ type }) => type !== 'relation');
  try {
    const read = parseRecord(fields, data);
    desktopRecord(id, fields, data, data);
    const empty = (value: RecordValue | undefined) => value === undefined || value === null || value === '';
    return fields.every(({ key, type }) => empty(data[key]) || (type === 'text' || type === 'longtext' ? typeof data[key] === 'string' : data[key] === read[key]));
  } catch {
    return false;
  }
}

/** Finds the records of a file that are here already, by what they hold and by what they link to. */
function comparer(store: Store, redact: (data: RecordData) => RecordData) {
  const numbers = new Map<string, number>();
  const number = (key: string) => numbers.get(key) ?? (numbers.set(key, numbers.size), numbers.size - 1);
  /** What a record holds. Nothing, an empty text and an unticked box all count as empty. */
  const holds = (data: RecordData) => number(JSON.stringify(Object.entries(data).map(([key, value]) => [key, typeof value === 'string' ? value.trim() : value] as const)
    .filter(([, value]) => value !== null && value !== '' && value !== false).sort(([a], [b]) => (a < b ? -1 : 1))));
  const full = (own: number, data: RecordData, fields: Field[], of: (id: string) => number | undefined) => JSON.stringify([own,
    ...fields.flatMap(({ key, type }) => {
      const linked = type === 'relation' ? relationIds(data[key]).flatMap((id) => of(id) ?? []).sort((a, b) => a - b) : [];
      return linked.length ? [[key, linked]] : [];
    }).sort(([a], [b]) => (a! < b! ? -1 : 1))]);
  const known = new Map<string, { id: string; data: RecordData }[]>();
  const stored = (id: string) => known.get(id) ?? (known.set(id, store.listRecords(id, { limit: LIMITS.records }).records.reverse()
    .map((record) => ({ id: record.id, data: redact(record.data) }))), known.get(id)!);

  return (places: ImportPlace[], items: ExportedCollection[]) => {
    const inFile = new Map<string, number>();
    const own = places.map((place, index) => place.records.map((record, at) => {
      const value = holds(record.data);
      const id = items[index]!.recordIds?.[at];
      if (id) inFile.set(id, value);
      return value;
    }));
    const inStore = new Map<string, number>();
    const filled = places.filter((place) => !place.fresh);
    for (const place of filled) for (const { id, data } of stored(place.id)) inStore.set(id, holds(withoutLinks(data, place.fields)));
    for (const [index, place] of places.entries()) {
      if (place.fresh) continue;
      const free = new Map<string, string[]>();
      for (const { id, data } of stored(place.id)) {
        const key = full(inStore.get(id)!, data, place.fields, (linked) => inStore.get(linked));
        free.set(key, [...free.get(key) ?? [], id]);
      }
      for (const [at, record] of place.records.entries()) {
        const key = full(own[index]![at]!, items[index]!.records[at]!, place.fields.filter((field) => items[index]!.fields.some((item) => item.key === field.key)), (linked) => inFile.get(linked));
        // One record here stands for one in the file, so a second equal one in the file is new.
        const id = free.get(key)?.shift();
        Object.assign(record, id ? { id, same: true } : { same: false });
      }
    }
  };
}
