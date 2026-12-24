import { HistoryStore } from '../data/history';
import type { Store } from '../db/store';
import { sameValue } from '../domain/fields';
import { LumenError } from '../errors';
import type { MadeOp } from '../chat-changes/types';
import type { StepDone } from '../plan-setup/save';
import type { PlanMade } from './types';

const PREFIX = 'setting.plan.saved.';
/** A plan that changed datasets as well. A version of Lumen that knows only the other kind never takes back a part of it. As long as the other one. */
const SETUP = 'setting.plan.setup.';
const OURS = `(key GLOB '${PREFIX}*' OR key GLOB '${SETUP}*')`;
type SavedOp = Exclude<MadeOp, { op: 'set' }> | Omit<Extract<MadeOp, { op: 'set' }>, 'fields'>;
/** What Undo of a saved plan needs. Only ids, versions and times: the values stay in the history of the records. */
export interface PlanReceipt {
  at: number;
  /** Where it was saved from. The chat can be gone. */
  threadId: string;
  turnId: string;
  steps: number;
  made: SavedOp[];
  ended: PlanMade['ended'];
  /** What it did to datasets, in the order it was done. */
  acts?: StepDone[];
  undone?: number;
}

/**
 * The receipt of every saved plan, one row each, so that Undo needs neither the message nor the chat it came from. Versions of
 * Lumen that do not know them never read these keys.
 */
export class PlanReceipts {
  constructor(private readonly store: Store, private readonly now: () => number = Date.now) {}
  private get db() { return this.store.db; }

  save(id: string, { threadId, turnId, steps, made, ended, acts = [] }: Pick<PlanReceipt, 'threadId' | 'turnId' | 'steps' | 'acts'> & PlanMade) {
    const slim = made.map((op): SavedOp => { if (op.op !== 'set') return op; const { fields: _, ...rest } = op; return rest; });
    this.write(id, { at: this.now(), threadId, turnId, steps, made: slim, ended, ...(acts.length && { acts }) });
  }
  find(id: string): PlanReceipt | null {
    const row = this.db.query('SELECT value FROM meta WHERE key IN (?, ?)').get(`${PREFIX}${id}`, `${SETUP}${id}`) as { value: string } | null;
    return row && JSON.parse(row.value) as PlanReceipt;
  }
  undone(id: string) { this.write(id, { ...this.find(id)!, undone: this.now() }); }
  /** The ones that were not taken back, the newest first. */
  list(limit = 1_000) {
    const rows = this.db.query(`SELECT substr(key, ?1) AS id, value FROM meta WHERE ${OURS} AND json_extract(value, '$.undone') IS NULL ORDER BY json_extract(value, '$.at') DESC LIMIT ?2`).all(PREFIX.length + 1, limit) as { id: string; value: string }[];
    return rows.map(({ id, value }) => ({ id, receipt: JSON.parse(value) as PlanReceipt }));
  }

  /** What the plan wrote, with the values from the history. Refused when an older version was cleaned up since. */
  made({ made, ended }: PlanReceipt): PlanMade {
    const history = new HistoryStore(this.store);
    const version = (recordId: string, id: number) => {
      try { return history.find(recordId, id).data; } catch { throw new LumenError('plan_history_gone', 409); }
    };
    return { ended, made: made.map((op): MadeOp => {
      if (op.op !== 'set') return op;
      const [before, after] = [version(op.recordId, op.previous), version(op.recordId, op.version)];
      const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((key) => !sameValue(before[key], after[key]));
      return { ...op, fields: keys.map((key) => ({ key, before: before[key] ?? null, after: after[key] ?? null })) };
    }) };
  }

  /** How many saved plans could not be taken back any more once these versions are gone. `old` is what the clean-up removes. */
  ending(old: string, cutoff: number) {
    return (this.db.query(`SELECT count(*) AS count FROM meta WHERE ${OURS} AND json_extract(value, '$.undone') IS NULL AND (EXISTS (
      SELECT 1 FROM json_each(meta.value, '$.made') AS made JOIN (SELECT id AS version FROM record_versions WHERE ${old}) AS old
        ON old.version IN (json_extract(made.value, '$.previous'), json_extract(made.value, '$.version')) WHERE json_extract(made.value, '$.op') = 'set')
      -- An archived dataset comes back from the version that each of its entries had before.
      OR EXISTS (SELECT 1 FROM json_each(meta.value, '$.acts') AS act JOIN record_versions AS made ON made.collection_id = json_extract(act.value, '$.done.collectionId')
        AND made.id > json_extract(act.value, '$.done.from') AND made.id <= json_extract(act.value, '$.done.to') JOIN (SELECT id AS version FROM record_versions WHERE ${old}) AS old
        ON old.version = (SELECT max(id) FROM record_versions WHERE record_id = made.record_id AND id < made.id)))`).get(cutoff) as { count: number }).count;
  }

  /** Receipts that name a record or a dataset that was deleted for good go with it, also when an older version of Lumen deleted it. */
  sweep() {
    this.db.query(`DELETE FROM meta WHERE ${OURS} AND (NOT json_valid(value) OR EXISTS (
      SELECT 1 FROM json_each(meta.value, '$.made') AS made WHERE json_extract(made.value, '$.recordId') IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM records WHERE id = json_extract(made.value, '$.recordId')))
      OR EXISTS (SELECT 1 FROM json_each(meta.value, '$.made') AS made WHERE json_extract(made.value, '$.op') = 'link'
        AND NOT EXISTS (SELECT 1 FROM record_relationships WHERE id = json_extract(made.value, '$.id')))
      OR EXISTS (SELECT 1 FROM json_each(meta.value, '$.ended') AS ended WHERE NOT EXISTS (SELECT 1 FROM record_relationships WHERE id = json_extract(ended.value, '$.id')))
      OR EXISTS (SELECT 1 FROM json_each(meta.value, '$.acts') AS act WHERE json_extract(act.value, '$.done.collectionId') IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM collections WHERE id = json_extract(act.value, '$.done.collectionId'))))`).run();
  }

  private write(id: string, receipt: PlanReceipt) { this.db.query('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(`${receipt.acts ? SETUP : PREFIX}${id}`, JSON.stringify(receipt)); }
}
