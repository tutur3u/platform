import type { Database } from 'bun:sqlite';
import type { PlanStep } from '../plan-card/types';
import type { SetupPlan } from '../plan-setup/types';
import type { ChangeOp, ChangePayload } from './types';

const joins = (ops: readonly ChangeOp[], a: string, b: string) => ops.some((op) => op.op === 'link'
  && ((op.sourceId === a && op.targetId === b) || (op.sourceId === b && op.targetId === a)));

/** The connections that a plan makes. */
export const links = (steps: readonly PlanStep[]) => steps.flatMap((step): ChangeOp[] => step.do === 'connect' ? [{ op: 'link', sourceId: step.from, targetId: step.to, label: step.label }] : []);

/** Whether a change of this message connects these two records, so that nothing else offers the same. */
export function changeConnects(db: Database, turnId: string, a: string, b: string) {
  const rows = db.query("SELECT payload FROM learning_items WHERE turn_id = ? AND kind = 'marker' AND (key LIKE 'change:%' OR key LIKE 'plan:%')").all(turnId) as { payload: string }[];
  return rows.some(({ payload }) => { const { ops, steps } = JSON.parse(payload) as { ops?: ChangeOp[]; steps?: PlanStep[] }; return joins(ops ?? links(steps ?? []), a, b); });
}

/** The message was read for things to remember first. A connection it only offered there is now shown as a change. */
export function withdrawSame(db: Database, turnId: string, ops: readonly ChangeOp[]) {
  const rows = db.query("SELECT id, payload FROM learning_items WHERE turn_id = ? AND kind = 'link' AND status = 'proposed'").all(turnId) as { id: string; payload: string }[];
  for (const { id, payload } of rows) {
    const { sourceId, targetId } = JSON.parse(payload) as { sourceId: string; targetId: string };
    if (joins(ops, sourceId, targetId)) db.query('DELETE FROM learning_items WHERE id = ?').run(id);
  }
}

/**
 * A card for something new holds its words and no record. When a record of that name is deleted for good, they go too. A plan
 * can quote it in any of its steps. Then the whole card goes, because a plan is saved as it was shown or not at all.
 */
export function cardsNaming(db: Database, named: (text: string) => boolean) {
  const rows = db.query("SELECT id, turn_id AS turn, payload FROM learning_items WHERE kind = 'marker' AND (key LIKE 'change:%' OR key LIKE 'plan:%') AND status IN ('open', 'skipped')").all() as { id: string; turn: string; payload: string }[];
  return rows.filter(({ payload }) => named(wordsOn(JSON.parse(payload) as CardWords).filter((text) => typeof text === 'string').join('\n')));
}
type CardWords = Partial<ChangePayload> & { steps?: PlanStep[]; setup?: SetupPlan };
/** What a card says of its own: the values it would write, those it would replace, the words of a connection, and names for datasets. */
const wordsOn = ({ ops = [], ask, steps = [], setup }: CardWords): unknown[] => [
  ask?.name, ...ops.flatMap((op) => op.op === 'create' ? Object.values(op.data) : op.op === 'set' ? op.fields.flatMap(({ before, after }) => [before, after]) : [op.label]),
  ...steps.flatMap((step) => step.do === 'edit' ? [step.before, step.after] : step.do === 'add' ? Object.values(step.data) : [step.label]),
  ...setup?.steps.flatMap(texts) ?? [],
];

export function forgetCards(db: Database, cards: ReturnType<typeof cardsNaming>) {
  for (const { id } of cards) db.query('DELETE FROM learning_items WHERE id = ?').run(id);
}
/** Every word in a step for datasets. Ids, keys and types say nothing. */
const SILENT = new Set(['id', 'do', 'collectionId', 'key', 'after', 'type', 'target']);
const texts = (value: unknown): string[] => typeof value === 'string' ? [value] : typeof value !== 'object' || !value ? []
  : Array.isArray(value) ? value.flatMap(texts) : Object.entries(value).flatMap(([key, each]) => SILENT.has(key) ? [] : texts(each));
