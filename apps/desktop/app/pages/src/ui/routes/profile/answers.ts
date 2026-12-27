import type { Draft, FillField } from '../../../profile/types';

/** A draft as the person changed it. `at` tells which draft, and `before` what the field said when they began. */
export interface Edit { at: number; text: string; before: string }
export type Edits = Partial<Record<FillField, Edit>>;
/** One accepted draft. `before` is what the field says while the person agrees, and `at` tells which draft they saw. */
export interface Accepted { field: FillField; text: string; before: string; at: number }

/** Fields of one line, which nothing can be added below. What an organization does is written by a model and can be longer. */
const oneLine = ({ field, model }: Draft) => field === 'name' || field === 'my_role' || (field === 'role' && !model);
const editOf = (draft: Draft, edits: Edits) => edits[draft.field]?.at === draft.at ? edits[draft.field] : undefined;

/** A text with the lines of a draft below it that it does not have yet. */
function added(current: string, text: string) {
  const known = new Set(current.split('\n').map((line) => line.trim()));
  return [current.trimEnd(), ...text.split('\n').filter((line) => line.trim() && !known.has(line.trim()))].join('\n');
}

/**
 * What accepting a draft would save, with the person's own words when they edited it. A draft that was made without all of
 * what the field says now is added below that, so nothing they wrote goes away.
 */
export function answerTo(draft: Draft, edits: Edits, current: string) {
  const edit = editOf(draft, edits);
  const text = edit?.text ?? draft.text;
  const older = (edit?.before ?? draft.before).trim() !== current.trim();
  const add = (older || Boolean(draft.part)) && Boolean(current.trim()) && !oneLine(draft);
  const item: Accepted = { field: draft.field, text: add ? added(current, text) : text, before: current, at: draft.at };
  return { edited: edit?.text, text, older, add, item };
}

/** What "Accept all" saves: every draft the person sees whole, as edited. Older, partly read and empty ones wait for their own answer. */
export const together = (drafts: readonly Draft[], edits: Edits, current: (field: FillField) => string) => drafts.flatMap((draft) => {
  const { text, older, add, item } = answerTo(draft, edits, current(draft.field));
  return text.trim() && !older && !add ? [item] : [];
});
