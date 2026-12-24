import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { forgetFact, rememberFact } from '../chat/given';
import type { Store } from '../db/store';
import type { RecordValue } from '../domain/fields';
import { LumenError } from '../errors';
import { asWritten, checkHidden } from '../secrets/hidden';
import { redactStoredText } from '../secrets/redact';
import { checkOrder, factDate, localDay, standing } from './dates';
import { besideOf, canFollow, disagree, factValue, isOrigin, plainFact, sameFact } from './follow';
import { placeOf } from './sources';
import { CHECK_DAYS, CHECK_DEFAULT, FACT_LIMITS, type Fact, type FactSource, type FactSuggestion, type RecordFacts } from './types';

const DAY = 86_400_000;
const date = z.string().max(20).nullable().optional();
const text = (max: number) => z.string().trim().min(1).max(max);
const addSchema = z.strictObject({
  field: z.string().min(1).max(80).optional(), label: text(FACT_LIMITS.label).optional(), value: text(FACT_LIMITS.value).optional(),
  from: date, quote: z.string().trim().max(FACT_LIMITS.quote).optional(),
});
const seen = z.number().int();
const actionSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('check'), seen, undo: z.number().int().nonnegative().nullable().optional() }),
  z.strictObject({ action: z.literal('update'), seen, value: text(FACT_LIMITS.value), from: date }),
  z.strictObject({ action: z.literal('end'), seen, until: date }),
  z.strictObject({ action: z.literal('dates'), seen, from: date, until: date }),
  z.strictObject({ action: z.literal('reopen'), seen }),
  z.strictObject({ action: z.literal('keep'), seen, over: z.string().min(1).max(80) }),
  z.strictObject({ action: z.literal('beside'), seen, other: z.string().min(1).max(80) }),
  z.strictObject({ action: z.literal('remove'), seen }),
]);

const answerSchema = z.strictObject({ seen, fact: seen, answer: z.enum(['accept', 'both', 'decline', 'restore']) });

type Row = {
  id: string; record_id: string; field: string | null; label: string; value: string; true_from: string | null; true_until: string | null;
  learned_at: number; checked_at: number | null; state: Fact['state']; replaces: string | null; beside: string;
  actor: Fact['actor']; model: string | null; updated_at: number;
};
type SourceRow = { fact_id: string; kind: FactSource['kind']; ref: string | null; quote: string | null; stance: FactSource['stance']; added_at: number };

function valid<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new LumenError('invalid_request');
  return result.data;
}

/** What is known about a record, one piece at a time. Nothing here is ever decided or dated by Lumen alone. */
export class Facts {
  private readonly db;

  constructor(private readonly store: Store, private readonly now: () => number = Date.now) {
    this.db = store.db;
  }

  read(recordId: string): RecordFacts {
    return this.db.transaction(() => {
      const record = this.store.getRecord(recordId);
      const checkDays = this.checkDays(record.collectionId);
      const rows = this.db.query(`SELECT * FROM facts WHERE record_id = ? AND state IN ('current', 'past', 'refused')
        ORDER BY state != 'current', coalesce(true_until, true_from) DESC, learned_at DESC, rowid DESC`).all(recordId) as Row[];
      const sources = Map.groupBy(this.db.query(`SELECT s.* FROM fact_sources s JOIN facts f ON f.id = s.fact_id WHERE f.record_id = ? ORDER BY s.id`)
        .all(recordId) as SourceRow[], (row) => row.fact_id);
      const current = rows.filter((row) => row.state === 'current');
      const describe = (row: SourceRow): FactSource => {
        const source = { ...row, ref: row.ref && placeOf(this.db, row.ref) };
        return { kind: source.kind, ref: source.ref, title: this.sourceTitle(source), quote: source.quote, stance: source.stance, addedAt: source.added_at };
      };
      const waiting = this.db.query("SELECT * FROM facts WHERE record_id = ? AND state = 'suggested' ORDER BY rowid").all(recordId) as Row[];
      return {
        checkDays,
        suggestions: waiting.flatMap((row): FactSuggestion[] => {
          const fact = current.find((item) => item.id === row.replaces);
          const source = sources.get(row.id)?.[0];
          return fact ? [{ id: row.id, factId: fact.id, says: says(row, fact), value: row.value, date: row.true_from ?? row.true_until,
            source: source ? describe(source) : null, model: row.model, updatedAt: row.updated_at }] : [];
        }),
        facts: rows.map((row): Fact => ({
          id: row.id, recordId, field: row.field, label: row.label, value: row.value, trueFrom: row.true_from, trueUntil: row.true_until,
          learnedAt: row.learned_at, checkedAt: row.checked_at, state: row.state, replaces: row.replaces, actor: row.actor, model: row.model, updatedAt: row.updated_at,
          sources: (sources.get(row.id) ?? []).map(describe),
          standing: standing({ past: row.state !== 'current', from: row.true_from, until: row.true_until }, localDay(this.now())),
          due: row.state === 'current' && checkDays > 0 && !isOrigin(row) && this.now() - (row.checked_at ?? row.learned_at) >= checkDays * DAY,
          disagrees: row.state !== 'current' ? [] : current.filter((other) => disagree(row, other)).map((other) => other.id),
        })),
      };
    })();
  }

  add(recordId: string, body: unknown): RecordFacts {
    const input = valid(addSchema, body);
    const from = factDate(input.from);
    this.db.transaction(() => {
      const record = this.store.getRecord(recordId);
      let { label, value } = input;
      if (input.field) {
        const { fields } = this.store.getCollection(record.collectionId);
        const index = fields.findIndex((item) => item.key === input.field);
        const field = fields[index];
        if (!field || !canFollow(record.collectionId, field, index)) throw new LumenError('invalid_request');
        if (this.db.query("SELECT 1 FROM facts WHERE record_id = ? AND field = ? AND state = 'current'").get(recordId, input.field)) throw new LumenError('fact_exists', 409);
        // The record says what is true now, so the fact begins with its value.
        value = factValue(record.data[field.key]);
        // `value` is what the person saw. Their date and quote are about that one.
        if (input.value !== undefined && plainFact(input.value) !== plainFact(value)) throw new LumenError('fact_changed', 409);
        label = field.label;
      }
      if (!label || !value) throw new LumenError('invalid_request');
      const id = this.insert(recordId, { field: input.field ?? null, label, value, from, replaces: null });
      this.source(id, input.quote || null);
      rememberFact(this.db, recordId, value);
    }).immediate();
    return this.read(recordId);
  }

  act(id: string, body: unknown): RecordFacts {
    const input = valid(actionSchema, body);
    return this.db.transaction(() => {
      const row = this.row(id);
      // Two windows, or a save of the record in between: look again instead of overwriting.
      if (row.updated_at !== input.seen) throw new LumenError('fact_changed', 409);
      const current = row.state === 'current';
      // A suggestion is answered, not changed: one that says a fact ended has no value to be true again.
      const earlier = row.state === 'past' || row.state === 'refused';
      if (!current && !(earlier && ['dates', 'reopen', 'remove'].includes(input.action))) throw new LumenError('fact_changed', 409);
      switch (input.action) {
        case 'check':
          // `undo` puts back the day it was checked before.
          if ((input.undo ?? 0) > this.now()) throw new LumenError('invalid_request');
          this.db.query('UPDATE facts SET checked_at = ? WHERE id = ?').run(input.undo === undefined ? this.now() : input.undo, id);
          break;
        case 'update': {
          const from = factDate(input.from);
          const value = this.asField(row, input.value);
          if (plainFact(value) === plainFact(row.value)) throw new LumenError('fact_same');
          if (sameFact(value, row.value)) asWritten(() => this.correct(row, value, from));
          else {
            checkOrder(row.true_from, from);
            asWritten(() => this.replace(row, value, from));
          }
          break;
        }
        case 'end': {
          const until = factDate(input.until);
          checkOrder(row.true_from, until);
          this.end(row, until);
          if (row.field) this.setField(row, null);
          break;
        }
        case 'dates': {
          const [from, until] = [factDate(input.from), current ? null : factDate(input.until)];
          checkOrder(from, until);
          // Dates on a value that was decided against say that it was true once after all.
          this.db.query("UPDATE facts SET true_from = ?, true_until = ?, state = CASE state WHEN 'refused' THEN 'past' ELSE state END WHERE id = ?").run(from, until, id);
          break;
        }
        case 'reopen':
          // A field's value is changed in the record, where the newer value can be seen.
          if (current || row.field) throw new LumenError('invalid_request');
          this.room(row.record_id);
          this.db.query("UPDATE facts SET state = 'current', true_until = NULL WHERE id = ?").run(id);
          break;
        case 'keep': {
          const other = this.other(row, input.over);
          // Nobody said that the other one was ever true.
          this.db.query("UPDATE facts SET state = 'refused' WHERE id = ?").run(other.id);
          this.touch(other.id);
          if (other.field) {
            // The field follows the fact that was kept.
            const kept = { ...row, field: other.field };
            const value = this.asField(kept, row.value);
            this.db.query('UPDATE facts SET field = ?, label = ?, value = ? WHERE id = ?').run(other.field, other.label, value, id);
            this.setField(kept, value);
          }
          break;
        }
        case 'beside': {
          const other = this.other(row, input.other);
          this.db.query('UPDATE facts SET beside = ? WHERE id = ?').run(JSON.stringify([...besideOf(row), other.id]), id);
          break;
        }
        case 'remove':
          this.db.query('DELETE FROM facts WHERE id = ?').run(id);
          forgetFact(this.db, row.record_id, row.value, this.words(row.record_id), `${row.label}\n${this.store.links.describe(row.record_id)?.title ?? ''}`);
          break;
      }
      this.touch(id);
      return this.read(row.record_id);
    }).immediate();
  }

  /** A person's answer to a suggestion. `fact` is the fact as they saw it. */
  answer(id: string, body: unknown): RecordFacts {
    const input = valid(answerSchema, body);
    return this.db.transaction(() => {
      const row = this.row(id);
      const open = input.answer === 'restore' ? 'declined' : 'suggested';
      // Taking a refusal back needs no look at the fact: it only asks again.
      if (row.state !== open || (open === 'suggested' && row.updated_at !== input.seen)) throw new LumenError('fact_changed', 409);
      if (input.answer === 'decline' || input.answer === 'restore') {
        // A declined one stays, so that the same sentence does not ask again.
        this.db.query('UPDATE facts SET state = ? WHERE id = ?').run(input.answer === 'decline' ? 'declined' : 'suggested', id);
        this.touch(id);
        return this.read(row.record_id);
      }
      const fact = this.row(row.replaces ?? '');
      if (fact.state !== 'current' || fact.updated_at !== input.fact) throw new LumenError('fact_changed', 409);
      const kind = says(row, fact);
      if (kind === 'changed') checkHidden({ value: row.value }, { value: fact.value });
      if (input.answer === 'both') {
        // Both stand side by side as a disagreement until someone decides.
        if (kind !== 'changed') throw new LumenError('invalid_request');
        this.room(row.record_id);
        this.db.query("UPDATE facts SET state = 'current', field = NULL, replaces = NULL WHERE id = ?").run(id);
        this.touch(id);
        return this.read(row.record_id);
      }
      let kept = fact.id;
      if (kind === 'same') this.db.query('UPDATE facts SET checked_at = ? WHERE id = ?').run(this.now(), fact.id);
      else {
        checkOrder(fact.true_from, row.true_from ?? row.true_until);
        if (kind === 'ended') {
          this.end(fact, row.true_until);
          if (fact.field) this.setField(fact, null);
        } else {
          kept = this.replace(fact, row.value, row.true_from) ?? fact.id;
          this.db.query('DELETE FROM fact_sources WHERE fact_id = ?').run(kept);
        }
      }
      // The fact now names the text it came from, and that sentence counts as answered.
      this.db.query('UPDATE fact_sources SET fact_id = ?, stance = ? WHERE fact_id = ?').run(kept, kind === 'ended' ? 'contradicts' : 'supports', id);
      this.db.query('DELETE FROM facts WHERE id = ?').run(id);
      this.touch(kept);
      return this.read(row.record_id);
    }).immediate();
  }

  checkDays(collectionId: string) {
    const saved = Number(this.store.getSetting(`facts.check.${collectionId}`) ?? CHECK_DEFAULT);
    return CHECK_DAYS.find((days) => days === saved) ?? CHECK_DEFAULT;
  }

  setCheckDays(collectionId: string, value: unknown) {
    this.store.getCollection(collectionId);
    if (!CHECK_DAYS.some((days) => days === value)) throw new LumenError('invalid_setting');
    this.store.setSetting(`facts.check.${collectionId}`, value === CHECK_DEFAULT ? null : String(value));
    return { checkDays: this.checkDays(collectionId) };
  }

  private row(id: string) {
    const row = this.db.query('SELECT f.* FROM facts f JOIN records r ON r.id = f.record_id WHERE f.id = ? AND r.deleted = 0').get(id) as Row | null;
    if (!row) throw new LumenError('not_found', 404);
    return row;
  }

  /** The other side of a disagreement that is still open. */
  private other(row: Row, id: string) {
    const other = this.row(id);
    if (other.record_id !== row.record_id || other.state !== 'current' || !disagree(row, other)) throw new LumenError('fact_changed', 409);
    return other;
  }

  /** Before one more fact is current. */
  private room(recordId: string) {
    const { n } = this.db.query("SELECT count(*) AS n FROM facts WHERE record_id = ? AND state = 'current'").get(recordId) as { n: number };
    if (n >= FACT_LIMITS.perRecord) throw new LumenError('limit_reached');
  }

  private insert(recordId: string, fact: { field: string | null; label: string; value: string; from: string | null; replaces: string | null }) {
    this.room(recordId);
    const id = randomUUID();
    this.db.query(`INSERT INTO facts (id, record_id, field, label, value, true_from, learned_at, state, replaces, actor, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'current', ?, 'user', ?)`)
      .run(id, recordId, fact.field, redactStoredText(fact.label), fact.field ? fact.value : redactStoredText(fact.value), fact.from, this.now(), fact.replaces, this.now());
    return id;
  }

  private source(factId: string, quote: string | null) {
    this.db.query("INSERT INTO fact_sources (fact_id, kind, quote, added_at) VALUES (?, 'person', ?, ?)").run(factId, quote && redactStoredText(quote), this.now());
  }

  /** The same fact with better capitals or spaces keeps its dates and source, unless a date is given. */
  private correct(row: Row, value: string, from: string | null) {
    if (row.field) this.setField(row, value);
    else this.db.query('UPDATE facts SET value = ? WHERE id = ?').run(redactStoredText(value), row.id);
    if (from) this.db.query('UPDATE facts SET true_from = ? WHERE id = ?').run(from, row.id);
  }

  /** A number as its field will hold it, so that "5.0" and 5 are one value. */
  private asField(row: Row, value: string) {
    const field = row.field && this.store.getCollection(this.store.getRecord(row.record_id).collectionId).fields.find((item) => item.key === row.field);
    return field && field.type === 'number' && Number.isFinite(Number(value)) ? factValue(Number(value)) : value;
  }

  /** Returns the new fact. */
  private replace(row: Row, value: string, from: string | null) {
    if (!row.field) {
      this.end(row, from);
      const id = this.insert(row.record_id, { field: null, label: row.label, value, from, replaces: row.id });
      this.source(id, null);
      return id;
    }
    // Saving the record makes the new fact, in the same way as an edit anywhere else.
    this.setField(row, value);
    this.db.query('UPDATE facts SET true_until = ? WHERE id = ?').run(from, row.id);
    const next = this.db.query("SELECT id FROM facts WHERE record_id = ? AND field = ? AND state = 'current'").get(row.record_id, row.field) as { id: string } | null;
    if (next) this.db.query('UPDATE facts SET true_from = ? WHERE id = ?').run(from, next.id);
    return next?.id;
  }

  private end(row: Row, until: string | null) {
    this.db.query("UPDATE facts SET state = 'past', true_until = ? WHERE id = ?").run(until, row.id);
    this.touch(row.id);
  }

  private setField(row: Row, value: RecordValue) {
    const record = this.store.getRecord(row.record_id);
    const field = this.store.getCollection(record.collectionId).fields.find((item) => item.key === row.field);
    // A removed field lets go of its facts, so this fact is not what the person saw.
    if (!field) throw new LumenError('fact_changed', 409);
    if (factValue(record.data[field.key]) === factValue(value)) return;
    // A task that is done stays "done" until its check mark goes too.
    const done = record.collectionId === 'default-tasks' && field.key === 'status' ? { done: value === 'done' } : {};
    const saved = this.store.updateRecord(record.id, { ...record.data, ...done, [field.key]: value });
    // Some fields always hold a value. The fact may not say otherwise.
    if (value === null ? factValue(saved.data[field.key]) : factValue(saved.data[field.key]) === factValue(record.data[field.key])) throw new LumenError('fact_needs_value', 409);
  }

  /** What a record says now, with the facts that are left. */
  private words(recordId: string) {
    const { data } = this.db.query('SELECT data FROM records WHERE id = ?').get(recordId) as { data: string };
    const facts = this.db.query("SELECT value FROM facts WHERE record_id = ? AND state IN ('current', 'past')").all(recordId) as { value: string }[];
    return [...Object.values(JSON.parse(data) as object).map(String), ...facts.map(({ value }) => value)].join('\n');
  }

  private touch(id: string) {
    this.db.query('UPDATE facts SET updated_at = max(?, updated_at + 1) WHERE id = ?').run(this.now(), id);
  }

  private sourceTitle({ kind, ref }: SourceRow) {
    if (!ref) return null;
    const sql = kind === 'chat' ? 'SELECT t.title FROM chat_turns c JOIN chat_threads t ON t.id = c.thread_id WHERE c.id = ?'
      : kind === 'import' ? 'SELECT title FROM raw_inputs WHERE id = ?' : null;
    if (sql) return (this.db.query(sql).get(ref) as { title: string } | null)?.title ?? null;
    return kind === 'record' || kind === 'file' ? this.store.links.describe(ref)?.title ?? null : null;
  }
}

const says = (row: Row, fact: Row): FactSuggestion['says'] => !row.value ? 'ended' : sameFact(row.value, fact.value) ? 'same' : 'changed';
