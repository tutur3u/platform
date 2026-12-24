import { z } from 'zod';
import { HistoryStore } from '../data/history';
import type { Collection, Store } from '../db/store';
import { FIELD_TYPES } from '../domain/field-types';
import { type Field, RECORD_ID, type RecordData, type RecordValue, sameValue } from '../domain/fields';
import { relationMatcher } from '../domain/resolve-relations';
import { sameText } from '../domain/same-text';
import { LumenError } from '../errors';
import { attachFacts, definitionAt, factsOf, fieldOf, ownDataset, recordsAt, REWRITE_MAX, rewriteField, versionOf } from './before';
import { converter } from './convert-field';
import { datasetNow, fitting } from './fields';
import { type Action, type ActionContext, ActionChanged, type Preview, seenOf } from './types';

/** So many values that do not fit are shown by name. */
const EXAMPLES = 5;
const place = { collectionId: z.string().regex(RECORD_ID), key: z.string().max(40) };
const option = z.string().trim().min(1).max(80);

/** What the entries say in a field that becomes another one. */
interface Look {
  label: string;
  from: Field;
  to: Field;
  /** Entries that say something there, and those whose value has no place in the new type. */
  total: number;
  lost: number;
  /** Some of those, as they are at this moment. */
  examples: { id: string; title: string; value: string }[];
  same?: string;
}
interface Done { collectionId: string; key: string; version: number; from: number; to: number; lost: number; facts: string[]; now: string }

const kindOf = ({ type, options, target }: Field) => seenOf([type, options, target]);
const rowsOf = (store: Store, id: string) => (store.db.query('SELECT id, data FROM records WHERE collection_id = ? AND deleted = 0 ORDER BY created_at, rowid').all(id) as { id: string; data: string }[])
  .map((row) => ({ id: row.id, data: JSON.parse(row.data) as RecordData }));
const says = (value: RecordValue | undefined): value is string | number | true => value !== undefined && value !== null && value !== '' && value !== false;
/** The same answer. Saving an entry writes "no" into an empty box for yes or no, and that is still no answer. */
const unchanged = (then: RecordValue | undefined, now: RecordValue) => sameValue(then, now) || (!says(then) && !says(now));

function reading(store: Store, from: Field, to: Field, values: readonly RecordValue[]) {
  const match = to.type === 'relation' && to.target ? relationMatcher(store.links.titlesInOrder(to.target)) : () => undefined;
  return converter(from, to, values, { match, title: (id) => store.links.describe(id)?.title || undefined });
}

/** What every entry says now and would say then. */
function work(store: Store, collection: Collection, from: Field, to: Field) {
  const rows = rowsOf(store, collection.id).filter(({ data }) => says(data[from.key]));
  if (rows.length > REWRITE_MAX) throw new LumenError('limit_reached');
  const read = reading(store, from, to, rows.map(({ data }) => data[from.key]!));
  return rows.map(({ id, data }) => ({ id, title: String(data[collection.fields[0]!.key] ?? ''), before: data[from.key]!, after: read(data[from.key]!) }));
}

function preview({ store }: ActionContext, collection: Collection, from: Field, to: Field): Preview<Look> {
  const first = collection.fields[0] === from;
  fitting(store, collection.fields.map((each) => each === from ? to : each), from.target === to.target ? [] : [to]);
  const all = work(store, collection, from, to);
  const lost = all.filter(({ after }) => after === undefined);
  // An entry without a name could not be opened or saved any more.
  if (first && (lost.length || to.type === 'boolean')) throw new LumenError('invalid_fields');
  const shown = (value: RecordValue) => from.type === 'relation' ? String(value).split(',').map((id) => store.links.describe(id)?.title ?? id).join(', ') : String(value);
  return {
    look: { label: from.label, from, to, total: all.length, lost: lost.length, examples: lost.slice(0, EXAMPLES).map(({ id, title, before }) => ({ id, title, value: shown(before).slice(0, 200) })), ...(kindOf(from) === kindOf(to) && { same: from.key }) },
    // Every single value is a part of it, so that nothing is emptied that was not counted.
    seen: seenOf([collection.id, collection.name, from, to, all.map(({ id, before, after }) => [id, before, after ?? null])]),
    asks: lost.length ? ['loses'] : [],
  };
}

function write({ store }: ActionContext, id: string, from: Field, to: Field, lost: number): Done {
  const collection = store.getCollection(id);
  const [version, facts, start] = [versionOf(store, id), factsOf(store, id, from.key), recordsAt(store)];
  const next = new Map(work(store, collection, from, to).map((each) => [each.id, each.after]));
  // A fact of a value that is emptied stays as it is, only without the field.
  const free = store.db.query("UPDATE facts SET field = NULL WHERE record_id = ? AND field = ? AND state = 'current'");
  for (const [record, after] of next) if (after === undefined) free.run(record, from.key);
  store.updateFields(id, collection.fields.map((each) => each.key === from.key ? to : each));
  // A box that nobody ticked said nothing, so nothing stands there afterwards.
  rewriteField(store, id, from.key, (_, record) => next.get(record) ?? null);
  return { collectionId: id, key: from.key, version, from: start, to: recordsAt(store), lost, facts, now: kindOf(to) };
}

/** Every entry gets back what it had, and one that is newer or was changed since is read the other way round. */
function undo({ store }: ActionContext, { collectionId, key, version, from: start, to: end, facts, now }: Done) {
  const collection = datasetNow(store, collectionId);
  if (!collection) return;
  const field = collection.fields.find((each) => each.key === key);
  const before = definitionAt(store, version).fields.find((each) => each.key === key);
  if (!field || !before || kindOf(field) !== now) throw new ActionChanged(collection.name);
  const { label: _, ...kind } = before;
  const old: Field = { ...kind, label: field.label };
  const history = new HistoryStore(store);
  const written = new Map((store.db.query('SELECT record_id AS id, max(id) AS version FROM record_versions WHERE collection_id = ? AND id > ? AND id <= ? GROUP BY record_id').all(collectionId, start, end) as { id: string; version: number }[]).map((each) => [each.id, each.version]));
  // The change wrote entries, and none of those versions is left: nobody can tell any more what was emptied.
  const rows = rowsOf(store, collectionId);
  if (end > start && !written.size && rows.length) throw new LumenError('plan_history_gone', 409);
  const read = reading(store, field, old, rows.map(({ data }) => data[key] ?? null));
  const next = new Map(rows.map(({ id, data }): [string, RecordValue] => {
    const value = data[key] ?? null;
    const made = written.get(id);
    if (made !== undefined) {
      const [own, previous] = history.list(id, made + 1, 2).versions;
      if (own?.id !== made || !previous) throw new LumenError('plan_history_gone', 409);
      if (unchanged(own.data[key], value)) return [id, previous.data[key] ?? null];
    } else {
      // Nothing was written here, because it read the same in both types, also when it fitted neither. It is still what stood there before.
      const old = history.list(id, start + 1, 1).versions[0];
      if (old && unchanged(old.data[key], value)) return [id, old.data[key] ?? null];
    }
    if (!says(value)) return [id, null];
    const back = read(value);
    if (back === undefined) throw new ActionChanged(collection.name);
    return [id, back];
  }));
  store.updateFields(collectionId, collection.fields.map((each) => each === field ? old : each));
  rewriteField(store, collectionId, key, (_, record) => next.get(record) ?? null);
  attachFacts(store, facts, old);
}

const typeInput = z.strictObject({ ...place, type: z.enum(FIELD_TYPES), options: z.array(option).min(1).max(30).optional(), target: z.string().regex(RECORD_ID).optional() });
type TypeInput = z.infer<typeof typeInput>;
const becomes = (from: Field, { type, options, target }: Pick<TypeInput, 'type' | 'options' | 'target'>): Field => ({ key: from.key, label: from.label, type, ...(type === 'choice' && options && { options }), ...(type === 'relation' && target && { target }) });

/** Gives a field another type, or other choices. A value that does not fit is emptied, and the history keeps it. */
export const changeType: Action<TypeInput, Look, Done> = {
  input: typeInput,
  preview(at, input) {
    const collection = ownDataset(at.store, input.collectionId);
    const from = fieldOf(collection, input.key);
    return preview(at, collection, from, becomes(from, input));
  },
  apply: (at, { collectionId }, { from, to, lost }) => write(at, collectionId, from, to, lost),
  undo,
};

const removeInput = z.strictObject({ ...place, options: z.array(option).min(1).max(30) });
/** Takes choices away. Entries that have one of them are emptied there. */
export const removeChoices: Action<z.infer<typeof removeInput>, Look, Done> = {
  input: removeInput,
  preview(at, { collectionId, key, options: gone }) {
    const collection = ownDataset(at.store, collectionId);
    const from = fieldOf(collection, key);
    if (from.type !== 'choice') throw new LumenError('invalid_fields');
    return preview(at, collection, from, { ...from, options: from.options!.filter((each) => !gone.some((one) => sameText(one, each))) });
  },
  apply: (at, { collectionId }, { from, to, lost }) => write(at, collectionId, from, to, lost),
  undo,
};
