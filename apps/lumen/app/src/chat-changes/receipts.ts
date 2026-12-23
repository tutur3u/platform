import type { Database } from 'bun:sqlite';
import type { ChangeOp, ChangePayload } from './types';

const joins = (ops: readonly ChangeOp[], a: string, b: string) => ops.some((op) => op.op === 'link'
  && ((op.sourceId === a && op.targetId === b) || (op.sourceId === b && op.targetId === a)));

/** Whether a change of this message connects these two records, so that nothing else offers the same. */
export function changeConnects(db: Database, turnId: string, a: string, b: string) {
  const rows = db.query("SELECT payload FROM learning_items WHERE turn_id = ? AND kind = 'marker' AND key LIKE 'change:%'").all(turnId) as { payload: string }[];
  return rows.some(({ payload }) => joins((JSON.parse(payload) as Partial<ChangePayload>).ops ?? [], a, b));
}

/** The message was read for things to remember first. A connection it only offered there is now shown as a change. */
export function withdrawSame(db: Database, turnId: string, ops: readonly ChangeOp[]) {
  const rows = db.query("SELECT id, payload FROM learning_items WHERE turn_id = ? AND kind = 'link' AND status = 'proposed'").all(turnId) as { id: string; payload: string }[];
  for (const { id, payload } of rows) {
    const { sourceId, targetId } = JSON.parse(payload) as { sourceId: string; targetId: string };
    if (joins(ops, sourceId, targetId)) db.query('DELETE FROM learning_items WHERE id = ?').run(id);
  }
}

/** A card for something new holds its words and no record. When a record of that name is deleted for good, they go too. */
export function forgetCards(db: Database, named: (text: string) => boolean) {
  const rows = db.query("SELECT id, payload FROM learning_items WHERE kind = 'marker' AND key LIKE 'change:%' AND status IN ('open', 'skipped')").all() as { id: string; payload: string }[];
  for (const { id, payload } of rows) {
    const { ops, ask } = JSON.parse(payload) as ChangePayload;
    const said = ops.flatMap((op) => op.op === 'create' ? Object.values(op.data) : op.op === 'set' ? op.fields.flatMap(({ before, after }) => [before, after]) : [op.label]);
    if (named([ask?.name, ...said].filter((text) => typeof text === 'string').join('\n'))) db.query('DELETE FROM learning_items WHERE id = ?').run(id);
  }
}
