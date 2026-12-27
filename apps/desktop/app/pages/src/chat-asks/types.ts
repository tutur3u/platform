import { asksValue, soundValue } from './values';

/** How a question is answered. Every one also takes words of the person's own, and can be left to Lumen. */
export const ASK_KINDS = ['single', 'multiple', 'text', 'yes_no', 'number', 'slider', 'date', 'dates'] as const;
export type AskKind = (typeof ASK_KINDS)[number];

/** An amount, or a day written as YYYY-MM-DD. */
export type AskValue = number | string;

export interface AskOption {
  label: string;
  /** What tells it from the others. */
  note?: string;
  recommended?: true;
}

export interface AskQuestion {
  kind: AskKind;
  question: string;
  /** Only for one or several choices. */
  options?: AskOption[];
  /** Only for amounts and days: the smallest and the largest, or the first and the last. A slider has both, and a step. */
  min?: AskValue;
  max?: AskValue;
  step?: number;
  unit?: string;
  /** What Lumen would take. */
  suggested?: Pick<AskPick, 'value' | 'until'>;
}

/**
 * Questions the chat's model asks the person. Kept in the activity of its message, and once more as plain text at the end of
 * the answer. A press on the card only writes the person's next message: it is never a yes to saving, deleting, sending or
 * spending anything.
 */
export interface AskCard {
  questions: AskQuestion[];
  /** How many characters at the end of the answer say the same in plain text. */
  tail: number;
}

/** The answer to one question. With nothing in it, the person left it to Lumen. */
export interface AskPick {
  /** Places in the list of options. For yes or no, 0 is yes and 1 is no. */
  picked?: number[];
  /** An amount or a day. For several days the first one, and `until` is the last. */
  value?: AskValue;
  until?: string;
  /** What the person wrote. */
  text?: string;
}

export const ASK_LIMITS = {
  questions: 4, options: { min: 2, max: 8 }, question: 240, label: 80, note: 140, unit: 12,
  /** Of all questions together, above their answers in the person's message. */
  quoted: 480,
  /** All that can be chosen on one card, as a message. The rest of a message is room for the person's own words. */
  chosen: 1_500,
  /** Cards in a row for somebody who asked to be led through something. */
  row: 12,
} as const;

/** The longest message a chat takes. */
export const ANSWER_LIMIT = 2_000;

/** A stored card. A kind of question that only a newer Lumen knows is answered in words. */
export function cardOf(stored: unknown): AskCard | undefined {
  const card = stored as AskCard | undefined;
  if (!card || !Array.isArray(card.questions) || !card.questions.length || !card.questions.every((item) => typeof item?.question === 'string')) return undefined;
  const known = (item: AskQuestion) => ASK_KINDS.includes(item.kind) && (item.kind === 'text' || item.kind === 'yes_no' || (asksValue(item.kind) ? soundValue(item) : Array.isArray(item.options)));
  return { tail: Number.isSafeInteger(card.tail) && card.tail > 0 ? card.tail : 0, questions: card.questions.map((item) => known(item) ? item : { kind: 'text', question: item.question }) };
}
