import type { Database } from 'bun:sqlite';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Store } from '../db/store';
import type { Field, RecordData } from '../domain/fields';
import { LumenError } from '../errors';
import { redactStoredText } from '../secrets/redact';
import { checkOrder, factDate } from './dates';
import { besideOf, canFollow, factKey, factValue, sameFact } from './follow';
import { placeOf } from './sources';
import { FACT_LIMITS } from './types';

const SOURCES = 50;
const time = z.number().int().nonnegative().max(253_402_214_400_000);
const id = z.string().min(1).max(80);
const date = z.string().max(10).nullable();
const sourceSchema = z.strictObject({
  kind: z.enum(['person', 'import', 'file', 'chat', 'record', 'model']), ref: id.nullable(),
  quote: z.string().max(FACT_LIMITS.quote).nullable(), stance: z.enum(['supports', 'contradicts']), addedAt: time,
});
const factSchema = z.strictObject({
  id, record: id, field: z.string().max(40).nullable(), label: z.string().trim().min(1).max(FACT_LIMITS.label), value: z.string().min(1).max(FACT_LIMITS.value),
  trueFrom: date, trueUntil: date, learnedAt: time, checkedAt: time.nullable(), changedAt: time, state: z.enum(['current', 'past', 'refused']),
  replaces: id.nullable(), beside: z.array(id), actor: z.enum(['user', 'model', 'import', 'system']),
  model: z.string().max(400).nullable(), sources: z.array(sourceSchema).max(SOURCES),
});
/** A fact as the full export writes it. Suggestions that wait for an answer are not part of it. */
export type ExportedFact = z.infer<typeof factSchema>;

type Row = {
  id: string; record_id: string; field: string | null; label: string; value: string; true_from: string | null; true_until: string | null; learned_at: number;
  checked_at: number | null; state: ExportedFact['state'] | 'suggested' | 'declined'; replaces: string | null; beside: string; actor: ExportedFact['actor']; model: string | null; updated_at: number;
};
type Source = { kind: ExportedFact['sources'][number]['kind']; ref: string | null; version_id: number | null; quote: string | null; stance: 'supports' | 'contradicts'; added_at: number };

const KEPT = "f.state IN ('current', 'past', 'refused')";
const sourcesOf = (db: Database, fact: string) => db.query('SELECT kind, ref, version_id, quote, stance, added_at FROM fact_sources WHERE fact_id = ? ORDER BY id').all(fact) as Source[];

const asked = (state: Row['state']) => state === 'suggested' || state === 'declined';

/** Writes facts under new ids. What they point to among themselves goes along; what stayed behind is dropped. */
function insert(db: Database, rows: Row[], sources: (row: Row) => Source[]) {
  const ids = new Map(rows.map((row) => [row.id, randomUUID() as string]));
  for (const row of rows) {
    const fresh = ids.get(row.id)!;
    db.query(`INSERT INTO facts (id, record_id, field, label, value, true_from, true_until, learned_at, checked_at, state, replaces, beside, actor, model, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(fresh, row.record_id, row.field, row.label, row.value, row.true_from, row.true_until, row.learned_at, row.checked_at, row.state,
        row.replaces && (ids.get(row.replaces) ?? null), JSON.stringify(besideOf(row).flatMap((other) => ids.get(other) ?? [])), row.actor, row.model, row.updated_at);
    for (const source of sources(row)) {
      db.query('INSERT INTO fact_sources (fact_id, kind, ref, version_id, quote, stance, added_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(fresh, source.kind, source.ref, source.version_id, source.quote, source.stance, source.added_at);
    }
  }
}

/** Fits the facts of one record to its fields: one that does not say what its field holds goes on by itself. */
function fit(rows: Row[], { id: collectionId, fields }: { id: string; fields: Field[] }, data: RecordData) {
  const taken = new Set<string>();
  return rows.map((row): Row => {
    const index = fields.findIndex((field) => field.key === row.field);
    const field = fields[index];
    const follows = field && canFollow(collectionId, field, index) && (row.state !== 'current' || (sameFact(factValue(data[field.key]), row.value) && !taken.has(field.key)));
    if (!follows) return { ...row, field: null };
    if (row.state !== 'current') return { ...row, label: field.label };
    taken.add(field.key);
    return { ...row, label: field.label, value: factValue(data[field.key]) };
  });
}

/**
 * Gives a copy of a record the facts of the original, with their dates, sources and earlier values.
 * `fieldOf` names the field that took over the values of a field. Without one, a fact goes on by itself.
 * A record that is moved takes its suggestions along as well, those waiting and those turned down. A copy does not.
 */
export function copyFacts(store: Store, from: string, to: string, fieldOf: (field: string) => string | null = (field) => field, moving = false) {
  const { db } = store;
  const rows = db.query(`SELECT f.* FROM facts f WHERE f.record_id = ?1 AND (${KEPT} OR (?2 AND f.state IN ('suggested', 'declined'))) ORDER BY f.rowid`).all(from, Number(moving)) as Row[];
  if (!rows.length) return;
  const { collectionId, data } = store.getRecord(to);
  const moved = rows.map((row): Row => ({ ...row, record_id: to, field: row.field && fieldOf(row.field) }));
  const facts = new Map(fit(moved.filter(({ state }) => !asked(state)), store.getCollection(collectionId), data).map((row) => [row.id, row]));
  // A suggestion is about the fact it would replace, so it stands where that one does now.
  insert(db, moved.map((row) => {
    if (!asked(row.state)) return facts.get(row.id)!;
    const about = facts.get(row.replaces ?? '');
    return { ...row, field: about?.field ?? null, label: about?.label ?? row.label };
  }), (row) => sourcesOf(db, row.id));
}

const originSchema = z.strictObject({ label: z.string().trim().min(1).max(FACT_LIMITS.label), values: z.array(z.string().max(FACT_LIMITS.value).nullable()) });
/** Where an import says each of `count` records comes from. */
export function originsFrom(body: unknown, count: number) {
  const { success, data } = originSchema.safeParse(body);
  if (!success || data.values.length !== count) throw new LumenError('invalid_request');
  return data;
}

/** Keeps where new records come from as a fact of each, so it needs no field in their dataset. */
export function originFacts(store: Store, records: readonly { id: string }[], { label, values }: ReturnType<typeof originsFrom>, now = Date.now()) {
  const rows = records.flatMap(({ id }, index): Row[] => {
    const value = redactStoredText(values[index]?.trim() ?? '');
    return value ? [{ id, record_id: id, field: null, label: redactStoredText(label), value, true_from: null, true_until: null, learned_at: now, checked_at: null,
      state: 'current', replaces: null, beside: '[]', actor: 'import', model: null, updated_at: now }] : [];
  });
  insert(store.db, rows, () => [{ kind: 'import', ref: null, version_id: null, quote: null, stance: 'supports', added_at: now }]);
}

/** `keyOf` gives the name a field has in the export. */
export function exportFacts(db: Database, records: ReadonlySet<string>, keyOf: (record: string, field: string) => string) {
  const text = (value: string, most: number) => redactStoredText(value).slice(0, most);
  const refOf = (ref: string | null) => {
    const place = ref && !records.has(ref) ? placeOf(db, ref) : ref;
    return place && records.has(place) ? place : null;
  };
  return (db.query(`SELECT f.* FROM facts f JOIN records r ON r.id = f.record_id WHERE r.deleted = 0 AND ${KEPT} ORDER BY f.rowid`).all() as Row[])
    .filter((row) => records.has(row.record_id)).map((row): ExportedFact => ({
      id: row.id, record: row.record_id, field: row.field && keyOf(row.record_id, row.field), label: text(row.label, FACT_LIMITS.label), value: text(row.value, FACT_LIMITS.value),
      trueFrom: row.true_from, trueUntil: row.true_until, learnedAt: row.learned_at, checkedAt: row.checked_at, changedAt: row.updated_at, state: row.state as ExportedFact['state'], replaces: row.replaces,
      beside: besideOf(row), actor: row.actor, model: row.model && text(row.model, 400),
      sources: sourcesOf(db, row.id).slice(-SOURCES).map((source) => ({ kind: source.kind, ref: refOf(source.ref),
        quote: source.quote && text(source.quote, FACT_LIMITS.quote), stance: source.stance, addedAt: source.added_at })),
    }));
}

/** Checks the facts in an export, for the preview and the import alike. `inFile` says whether the file has a record. */
function readFacts(input: unknown, inFile: (record: string) => boolean) {
  const parsed = z.array(factSchema).safeParse(input ?? []);
  if (!parsed.success || new Set(parsed.data.map((fact) => fact.id)).size !== parsed.data.length) throw new LumenError('invalid_import');
  return parsed.data.map((fact) => {
    if (!inFile(fact.record)) throw new LumenError('invalid_import');
    try {
      const dates = { trueFrom: factDate(fact.trueFrom), trueUntil: factDate(fact.trueUntil) };
      checkOrder(dates.trueFrom, dates.trueUntil);
      return { ...fact, ...dates };
    } catch { throw new LumenError('invalid_import'); }
  });
}

/** Whether a fact here has all that the file says about it: that it is over, its dates and its sources. More may be known here. */
function covers(own: ExportedFact, fact: ExportedFact, here: ReadonlyMap<string, string>) {
  const current = fact.state === 'current';
  return ((own.field && own.field === fact.field) || sameFact(own.label, fact.label)) && sameFact(own.value, fact.value)
    // That a person said "Not right" is only the same when it was said here too.
    && (fact.state === 'refused' ? own.state === 'refused' : own.state === 'past' || (current && own.state === 'current'))
    && (!fact.trueFrom || own.trueFrom === fact.trueFrom) && (!fact.trueUntil || current || own.trueUntil === fact.trueUntil)
    && (!fact.checkedAt || own.checkedAt === fact.checkedAt)
    // An import never takes over that a person said it, so that difference is none.
    && fact.sources.every((source) => own.sources.some((item) => item.stance === source.stance
      && (item.kind === source.kind || (source.kind === 'person' && item.kind === 'import') || (item.kind === 'person' && source.kind === 'import'))
      && (!source.ref || item.ref === here.get(source.ref)) && (!source.quote || (item.quote !== null && sameFact(item.quote, source.quote)))));
}

/**
 * How many facts of a full export stay out, whole or in part, because their record is here already and keeps its own.
 * `here` gives the record here for each one in the file that is here already.
 */
export function factsLeftOut(db: Database, input: unknown, here: ReadonlyMap<string, string>, inFile: ReadonlySet<string>) {
  const facts = readFacts(input, (record) => inFile.has(record)).filter((fact) => here.has(fact.record));
  const left = new Map<string, number>();
  if (!facts.length) return left;
  // As an export writes them, so that hidden words are compared hidden.
  // Only facts of the same value can be the same, so a long list is not compared with another one in full.
  const key = (record: string, value: string) => JSON.stringify([record, factKey(value)]);
  const known = Map.groupBy(exportFacts(db, new Set(here.values()), (_, field) => field), (fact) => key(fact.record, fact.value));
  for (const fact of facts) {
    const own = known.get(key(here.get(fact.record)!, fact.value)) ?? [];
    if (own.some((item) => covers(item, fact, here))) continue;
    left.set(fact.record, (left.get(fact.record) ?? 0) + 1);
  }
  return left;
}

/**
 * Reads the facts of a full export back. A file cannot show who really wrote it, so nothing in it is
 * taken as the word of the person who imports it: what "you" said there comes from an import here.
 * Only records in `added` get facts: one that was here already keeps the facts it has.
 */
export function importFacts(store: Store, input: unknown, recordIds: ReadonlyMap<string, string>, added: ReadonlySet<string>) {
  const sources = new Map<string, Source[]>();
  for (const [record, facts] of Map.groupBy(readFacts(input, (record) => recordIds.has(record)), (fact) => fact.record)) {
    const to = recordIds.get(record)!;
    // More current facts than may be added by hand are read as well: a copy of everything has to come back whole.
    const rows = facts.map((fact): Row => {
      sources.set(fact.id, fact.sources.map((source) => ({ kind: source.kind === 'person' ? 'import' : source.kind, ref: source.ref && (recordIds.get(source.ref) ?? null),
        version_id: null, quote: source.quote && redactStoredText(source.quote), stance: source.stance, added_at: source.addedAt })));
      return { id: fact.id, record_id: to, field: fact.field, label: redactStoredText(fact.label), value: fact.value, true_from: fact.trueFrom, true_until: fact.state === 'current' ? null : fact.trueUntil,
        learned_at: fact.learnedAt, checked_at: fact.checkedAt, state: fact.state, replaces: fact.replaces, beside: JSON.stringify(fact.beside),
        actor: fact.actor === 'model' ? 'model' : 'import', model: fact.actor === 'model' ? fact.model && redactStoredText(fact.model) : null, updated_at: fact.changedAt };
    });
    if (!added.has(to)) continue;
    const { collectionId, data } = store.getRecord(to);
    const fitted = fit(rows, store.getCollection(collectionId), data).map((row) => row.field ? row : { ...row, value: redactStoredText(row.value) });
    insert(store.db, fitted, (row) => sources.get(row.id) ?? []);
  }
}
