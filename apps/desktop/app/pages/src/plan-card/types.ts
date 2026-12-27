import type { MadeOp } from '../chat-changes/types';
import type { LinkedRecord } from '../db/links';
import type { Field, RecordData, RecordValue } from '../domain/fields';
import type { SetupView } from '../plan-setup/types';

/** The most of one plan. What does not fit is named on the card and never left out silently. */
export const PLAN = { steps: 20 } as const;
/** The makers whose models were measured with plans, by the id of their service. Models of all others keep to single changes. Add one here only after its run. */
export const MEASURED: readonly string[] = ['openai', 'anthropic', 'google'];

/** A record, or `new:` and the id of the step that adds it. */
export type RecordRef = string;
export const NEW = 'new:';

/** Where a value comes from that the person did not type: this field of this record, as it was in this version. */
export interface ValueSource { recordId: string; field: string; version: number }

/** What was said in the chat before a message: by the person, or by the one answer that the message replies to. */
export interface Before { text: string; of: 'message' | 'answer' }

/** One thing a plan does. `id` is only unique in its plan. Everything in it was checked before it was kept. */
export type PlanStep = {
  id: string;
  /** The person's own words in this message do not clearly say it, such as words in a quote, in a pasted text or next to a "not". The card shows such a step, but nobody has chosen it yet. */
  unsure?: true;
  /** The message says it in other words: a yes, a choice, that a field gets empty, or "works at". The card says that Lumen read it so. */
  read?: true;
  /** The words stand in an earlier message of the person, or are a suggestion of the answer before. The card says which. */
  of?: Before['of'];
  /** The answer has it from somewhere else: the records it stands in, or null for a place that Lumen cannot name. Without this, an answer suggested it by itself. */
  origin?: (string | null)[];
} & (
  | { do: 'edit'; recordId: string; field: string; before: RecordValue; after: RecordValue; source?: ValueSource; /** Lumen's own part of another step, such as the end of an event that moves. */ with?: string }
  | { do: 'add'; collectionId: string; data: RecordData; sources?: Record<string, ValueSource> }
  | { do: 'connect'; from: RecordRef; to: RecordRef; label: string }
  | { do: 'disconnect'; connection: string; updatedAt: number; from: string; to: string; label: string }
);

/** A step as a model proposes it. Nothing in it counts before `check.ts` compared it. Records are ids that Lumen gave it numbers for. */
export type Proposed =
  | { do: 'edit'; record: string; field: string; value: string; from?: { record: string; field: string }; /** The field gets empty. */ empty?: true }
  | { do: 'add'; name: string; dataset: string; title: string; values: { field: string; value: string; from?: { record: string; field: string } }[] }
  | { do: 'connect'; from: string; to: string; label: string }
  | { do: 'disconnect'; connection: string };

/** Why a proposed step is not on the card. */
export type LeftReason =
  /** Not a record of this chat, or one that nothing led to. */
  | 'record'
  | 'field'
  /** Neither the message nor the named record says this value. */
  | 'value'
  /** It is so already. */
  | 'there'
  /** Two steps say different things. */
  | 'differs'
  /** It needs a step that is not there. */
  | 'needs'
  /** The app itself would not take it. */
  | 'refused'
  /** The connection is on the card, but the time that the message names for it cannot be kept. */
  | 'time'
  | 'limit';
export interface Left { reason: LeftReason; step: Proposed }
export interface Checked { steps: PlanStep[]; left: Left[] }

export interface PlanMade {
  made: MadeOp[];
  /** Connections the plan ended. */
  ended: { id: string; updatedAt: number }[];
}

/** The records a step cannot do without, new ones not counted. */
export const recordsOf = (step: PlanStep): string[] => step.do === 'edit' ? [step.recordId] : step.do === 'add' ? [] : [step.from, step.to].filter((id) => !id.startsWith(NEW));

/** The steps that a step cannot go without. */
export const needs = (step: PlanStep): string[] => step.do === 'edit' ? step.with ? [step.with] : []
  : step.do === 'connect' ? [step.from, step.to].filter((id) => id.startsWith(NEW)).map((id) => id.slice(NEW.length)) : [];

/** The chosen steps without those that need one that was not chosen, and with Lumen's own parts of them. */
export function chosen(steps: readonly PlanStep[], ids: ReadonlySet<string>): PlanStep[] {
  const kept = new Set(steps.filter((step) => ids.has(step.do === 'edit' && step.with ? step.with : step.id)).map(({ id }) => id));
  return steps.filter((step) => kept.has(step.id) && needs(step).every((id) => kept.has(id)));
}

/** A saved plan where the chat it came from may be gone. */
export interface SavedPlan {
  id: string;
  at: number;
  steps: number;
  /** The chat, while it is still there. */
  threadId?: string;
  /** The records it changed or added, as far as they can still be opened. */
  records: { id: string; title: string }[];
  /** The names of the datasets and kinds of connection it made or changed, as long as they are there. */
  datasets?: string[];
}

export type PlanStatus = 'open' | 'skipped' | 'accepted' | 'undone';
/** A plan as its card shows it. */
export interface PlanView {
  id: string;
  threadId: string;
  turnId: string;
  status: PlanStatus;
  /** It was undone, and these new entries stay with what was added to them. */
  kept?: LinkedRecord[];
  /** All steps, or the ones that were saved. */
  steps: PlanStep[];
  /** Steps that cannot be saved as they stand, because something changed since. */
  late: string[];
  /** What was asked for and is not on the card, as far as it can be named. */
  left: { reason: LeftReason; recordId?: RecordRef; field?: string }[];
  /** What the answer read that some of the steps come from: the first records and files, and how many more. */
  read?: { records: string[]; more: number };
  records: Record<string, LinkedRecord | null>;
  fields: Record<string, Field[]>;
  /** What it changes in the datasets themselves. */
  setup?: SetupView;
  /** Tasks that repeat, so that done moves them on to their next day. */
  repeats: string[];
  updatedAt: number;
}
