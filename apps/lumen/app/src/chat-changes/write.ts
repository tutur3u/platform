import type { RelationshipStore } from '../db/relationships';
import type { Store } from '../db/store';
import { HistoryStore } from '../data/history';
import { withVersionContext } from '../data/history-context';
import { desktopRecord } from '../domain/desktop-records';
import { type RecordData, sameValue } from '../domain/fields';
import { LumenError } from '../errors';
import { type AddedSince, AddedToNew, addedSince, factsAbout, type Keep, OWN_FIELDS, withoutSaved } from './added-since';
import { ASKED, type ChangeOp, type ChangeResult, type FieldValue, type MadeOp, type ReplacedFact } from './types';

type Created = Extract<MadeOp, { op: 'create' }>;
type FactRow = { id: string; field: string; state: string; replaces: string | null; updated_at: number };
export type Written = Pick<ChangeResult, 'made' | 'same' | 'records' | 'relationships' | 'relationshipRevisions'>;

/**
 * Writes a change and takes it back. It goes the same way as an edit in the app: the store, the history, the facts that
 * follow a field and the relationships. The caller owns the transaction, so a change is made as a whole or not at all.
 */
export class ChangeWriter {
  private readonly history: HistoryStore;
  constructor(private readonly store: Store, private readonly relationships: RelationshipStore) {
    this.history = new HistoryStore(store);
  }
  private get db() { return this.store.db; }

  apply(ops: ChangeOp[], itemId: string, turnId: string): Written {
    const made: MadeOp[] = [];
    // Only what the change created. An older Lumen that opens these rows deletes the untouched ones of this list on Undo.
    const records: string[] = [];
    const relationshipRevisions: { id: string; label: string; updatedAt: number }[] = [];
    let created = '';
    for (const op of ops) {
      if (op.op === 'set') {
        const version = this.set(op, turnId);
        if (version) made.push(version);
      } else if (op.op === 'create') {
        this.fits(op.collectionId, Object.keys(op.data));
        const [record] = this.valid(() => this.store.createRecords(op.collectionId, [op.data], 'user'));
        if (!record) throw new LumenError('internal_error', 500);
        created = record.id;
        made.push({ op: 'create', recordId: record.id, version: this.fromChat(record.id) });
        records.push(record.id);
      } else {
        const sourceId = op.sourceId === ASKED ? created : op.sourceId;
        const link = this.link(sourceId, op.targetId, op.label, itemId);
        if (link) { made.push({ op: 'link', id: link.id, updatedAt: link.updatedAt }); relationshipRevisions.push(link); }
      }
    }
    return { made, ...(!made.length && { same: true as const }), records,
      ...(relationshipRevisions.length && { relationships: relationshipRevisions.map(({ id }) => id), relationshipRevisions }) };
  }

  /** A field can be removed, or get other choices, while a card waits. The store would leave such a value out without a word. */
  private fits(collectionId: string, keys: string[]) {
    const { fields } = this.store.getCollection(collectionId);
    if (!keys.every((key) => fields.some((field) => field.key === key))) throw new LumenError('learning_stale', 409);
  }
  private valid<T>(work: () => T): T {
    try { return work(); } catch (error) {
      throw error instanceof LumenError && error.code === 'invalid_record' ? new LumenError('learning_stale', 409) : error;
    }
  }

  /** The value it replaces must be the one the person saw. Another one since then is never written over. */
  private set({ recordId, fields }: Extract<ChangeOp, { op: 'set' }>, turnId: string): MadeOp | null {
    const { data, collectionId } = this.store.getRecord(recordId);
    this.fits(collectionId, fields.map(({ key }) => key));
    for (const { key, before, after } of fields) {
      if (!sameValue(data[key], before) && !sameValue(data[key], after)) throw new LumenError('record_changed', 409);
    }
    const open = fields.filter(({ key, after }) => !sameValue(data[key], after));
    if (!open.length) return null;
    const previous = this.history.latest(recordId);
    if (!previous || previous.deleted) throw new LumenError('record_changed', 409);
    const before = this.facts(recordId);
    this.valid(() => this.store.updateRecord(recordId, withFields(data, open)));
    if (this.history.latest(recordId)!.id === previous.id) return null;
    const version = this.fromChat(recordId);
    const known = new Set(before.map(({ id }) => id));
    const facts = this.facts(recordId).filter(({ id }) => !known.has(id)).map((fact) => {
      // The value was said in this message, so the fact names it as its source.
      this.db.query("UPDATE fact_sources SET kind = 'chat', ref = ? WHERE fact_id = ? AND kind = 'person'").run(turnId, fact.id);
      const old = fact.replaces ? this.fact(fact.replaces) : null;
      return { made: { id: fact.id, updatedAt: fact.updated_at }, before: old && { id: old.id, updatedAt: old.updated_at } };
    });
    return { op: 'set', recordId, version, previous: previous.id, fields: changes(data, this.store.getRecord(recordId).data), facts };
  }

  /** The history says that this version came from a chat. Everything else in it is as after any other edit. */
  private fromChat(recordId: string) {
    const { id } = this.history.latest(recordId)!;
    this.db.query("UPDATE record_versions SET kind = 'chat' WHERE id = ?").run(id);
    return id;
  }

  private link(sourceId: string, targetId: string, label: string, itemId: string) {
    if (sourceId === targetId) return null;
    try {
      const { relationship, created } = this.relationships.create({ sourceId, targetId, label, origin: 'learning', originRef: itemId });
      return created ? { id: relationship.id, label: relationship.label, updatedAt: relationship.updatedAt } : null;
    } catch (error) {
      if (error instanceof LumenError && error.code === 'link_exists') return null;
      throw error;
    }
  }

  /**
   * Puts everything back as it was, or changes nothing and says that something is different now. A new entry that got something since stays:
   * Undo says what that is, and only for an entry in `keep` it takes back the values alone.
   */
  undo(made: readonly MadeOp[], keep: Keep = {}) {
    const changed = (): never => { throw new LumenError('chat_change_changed', 409); };
    for (const op of made) {
      if (op.op !== 'link') continue;
      const link = this.relationships.find(op.id);
      if (link?.status !== 'active' || link.updatedAt !== op.updatedAt) changed();
      this.relationships.remove(op.id, op.updatedAt);
    }
    for (const op of made) {
      if (op.op === 'link') continue;
      const latest = this.history.latest(op.recordId);
      if (!latest || latest.deleted) return changed();
      if (op.op === 'create') {
        this.undoNew(op, keep[op.recordId] ?? null);
        continue;
      }
      for (const { made: fact, before } of op.facts) {
        if (this.fact(fact.id)?.updated_at !== fact.updatedAt || (before && this.fact(before.id)?.updated_at !== before.updatedAt)) changed();
      }
      if (latest.id === op.version) this.history.restore(op.recordId, op.previous, true, latest.id);
      else {
        // Other fields were edited since, and they stay as they are. Only what this change wrote goes back.
        if (op.fields.some(({ key, after }) => !sameValue(latest.data[key], after))) changed();
        const data: RecordData = { ...latest.data, ...Object.fromEntries(op.fields.map(({ key, before }) => [key, before])) };
        if (!this.checked(op.recordId, data, latest.data)) changed();
        withVersionContext(this.db, { actor: 'user', kind: 'edit' }, () => this.store.restoreRecord(op.recordId, data));
      }
      for (const { made: fact, before } of op.facts) this.factBack(fact, before);
    }
  }

  /** What a new entry got since it was saved, or null when it is as the save left it. A later change that was taken back again left it like that. */
  addedTo({ recordId, version }: Created): AddedSince | null {
    const { record, saved, now } = this.since(recordId, version);
    const added = addedSince(this.db, this.store.links, record, version, saved, now);
    return added && { ...added, back: this.without(recordId, saved, now).back };
  }
  private undoNew(op: Created, keep: readonly string[] | null) {
    const { recordId, version } = op;
    if (keep) {
      const { saved, now } = this.since(recordId, version);
      const { data, back } = this.without(recordId, saved, now, keep);
      if (back.length) withVersionContext(this.db, { actor: 'user', kind: 'edit' }, () => this.store.restoreRecord(recordId, data));
      return;
    }
    const added = this.addedTo(op);
    if (added) throw new AddedToNew([added]);
    this.history.deleteAs(recordId, 'user');
  }
  private since(recordId: string, version: number) {
    const [record, latest] = [this.store.links.describe(recordId), this.history.latest(recordId)];
    if (!record || !latest) throw new LumenError('chat_change_changed', 409);
    if (latest.id === version) return { record, saved: latest.data, now: latest.data };
    try { return { record, saved: this.history.find(recordId, version).data, now: latest.data }; } catch { throw new LumenError('plan_history_gone', 409); }
  }
  private without(recordId: string, saved: RecordData, now: RecordData, only?: readonly string[]) {
    const { fields } = this.store.getCollection(this.store.getRecord(recordId).collectionId);
    const held = new Set(factsAbout(this.db, recordId).flatMap(({ field }) => field ?? []));
    return withoutSaved(fields[0]!.key, saved, now, held, (next) => this.checked(recordId, next, now), only);
  }

  /** Whether Save would write exactly these values now. A card is offered only then, by the same rules as the write itself. */
  fitting(recordId: string, fields: readonly FieldValue[]) {
    const { data } = this.store.getRecord(recordId);
    if (fields.some(({ key, before, after }) => !sameValue(data[key], before) && !sameValue(data[key], after))) return false;
    const next = withFields(data, fields);
    const written = this.checked(recordId, next, data, data);
    // A repeating task that is done goes on to its next day, and its card says so.
    return written !== null && ((next.done === true && Boolean(data.repeat)) || fields.every(({ key, after }) => sameValue(written[key], after)));
  }

  /** A record as an edit would leave it, or null when it cannot say this. An event that ends before it starts could not be edited any more. */
  private checked(recordId: string, data: RecordData, now: RecordData, previous = data) {
    const { collectionId } = this.store.getRecord(recordId);
    const { fields } = this.store.getCollection(collectionId);
    try {
      const written = desktopRecord(collectionId, fields, data, previous, now);
      this.store.links.checkRelations(fields, data, now);
      return written;
    } catch (error) {
      if (error instanceof LumenError && error.code === 'invalid_record') return null;
      throw error;
    }
  }

  /** The earlier fact holds again. The one from the message goes, and so does the copy that following the field made of the earlier one. */
  private factBack(made: ReplacedFact, before: ReplacedFact | null) {
    this.db.query('DELETE FROM facts WHERE replaces = ? OR id = ?').run(made.id, made.id);
    if (before) this.db.query("UPDATE facts SET state = 'current', updated_at = max(?, updated_at + 1) WHERE id = ?").run(Date.now(), before.id);
  }

  private facts(recordId: string) {
    return this.db.query("SELECT id, field, state, replaces, updated_at FROM facts WHERE record_id = ? AND state = 'current' AND field IS NOT NULL").all(recordId) as FactRow[];
  }
  private fact(id: string) {
    return this.db.query('SELECT id, field, state, replaces, updated_at FROM facts WHERE id = ?').get(id) as FactRow | null;
  }
}

/** A record with new values. A task keeps `status` and `done` in step, and `done` decides. */
function withFields(data: RecordData, fields: readonly FieldValue[]): RecordData {
  const status = fields.find(({ key }) => key === 'status');
  return { ...data, ...Object.fromEntries(fields.map(({ key, after }) => [key, after])),
    ...(status && typeof data.done === 'boolean' && !fields.some(({ key }) => key === 'done') && { done: status.after === 'done' }) };
}

/** Every field that is different now. */
function changes(before: RecordData, after: RecordData): FieldValue[] {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((key) => !sameValue(before[key], after[key]))
    .map((key) => ({ key, before: before[key] ?? null, after: after[key] ?? null }));
}

/**
 * What a receipt says: the fields as they are now. A repeating task that is done goes on to its next day, so its receipt
 * shows that day and not "done".
 */
export function receipt(asked: readonly FieldValue[], made: readonly FieldValue[]): FieldValue[] {
  const kept = made.filter(({ key, after }) => asked.some((field) => field.key === key && sameValue(field.after, after)));
  const whole = asked.every(({ key, before, after }) => sameValue(before, after) || made.some((field) => field.key === key && sameValue(field.after, after)));
  return whole ? kept : made.filter(({ key }) => !OWN_FIELDS.includes(key));
}
