import type { AskQuestion } from './types';

const RUN = 3;
/** Eight words. A shorter question, such as "How many people work there?", shares everyday words with any text. */
const LEAST = 6;
const runs = (text: string) => {
  const words = text.normalize('NFC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return words.slice(RUN - 1).map((_, at) => words.slice(at, at + RUN).join(' '));
};

/**
 * Whether a sentence repeats what the model was told, word for word or nearly so: half of its groups of three words stand in
 * the instructions. What those quote are examples of an answer, and anybody may ask that. A small model once put "Lumen may offer that change on a card" to the person as
 * a question. Of 153 sentences on cards of real models only that one came near.
 */
export function copied(texts: readonly string[], instructions: string) {
  const told = new Set(instructions.split(/"[^"\n]*"/).flatMap(runs));
  return texts.flatMap((text) => text.split(/(?<=[.!?…])\s+/)).some((sentence) => {
    const all = runs(sentence);
    const found = all.filter((run) => told.has(run)).length;
    return all.length >= LEAST && found * 2 >= all.length;
  });
}

const GAP = /\[[^[\]\n]*\p{L}[^[\]\n]*\]|\{[^{}\n]*\p{L}[^{}\n]*\}/u;
/** These are gone once a call was read as plain words, and would leave "What does need?". */
const TAG = /<\p{L}[^<>\n]*>/u;
/**
 * Whether something was left to be filled in, such as "At least 1 [currency]". `input` is the call as the model wrote it. A
 * name can begin with "[Draft]", so an option is only one as a whole.
 */
export const unfilled = (questions: readonly AskQuestion[], input: unknown) => TAG.test(JSON.stringify(input) ?? '') || questions.some(({ question, unit = '', options = [] }) =>
  GAP.test(question) || GAP.test(unit) || options.some(({ label }) => GAP.exec(label)?.[0] === label.trim()));
